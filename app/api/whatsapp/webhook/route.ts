import { NextRequest, NextResponse } from 'next/server'
import prisma from '@/lib/prisma'
import { WHATSAPP, WA_KIND_WORDS, logOrder } from '@/lib/orderLog'
import {
  verifySignature,
  parseReply,
  findOrderForReply,
  applyCustomerResponse,
  responseForOption,
  logChat,
  isStopMessage,
  isStartMessage,
  setOptOut,
  CHAT_REF,
} from '@/lib/whatsapp'

export const dynamic = 'force-dynamic'

const NOT_SENT = '⚠️ Not sent:'

// Called by wa-service (signed with WA_WEBHOOK_SECRET):
//   { type: 'sent',    refId, messageId, poll?, pollError? }
//        a queued message reached WhatsApp (poll: the Confirm / Cancel poll sent right after it)
//   { type: 'failed',  refId, error }             it could not be sent
//   { type: 'vote',    refId, pollId, from, index, option, messageId }
//        the customer tapped an option on our poll (index -1: they took their vote back)
//   { type: 'message', from, text, quotedId?, messageId, media?, fromMe? }
//        a customer wrote to us (fromMe: we typed it on the business phone; media: photo / voice note…)
type WebhookEvent =
  | {
      type: 'sent'
      refId: string
      messageId: string
      poll?: { id: string; question: string; options: string[] }
      pollError?: string
    }
  | { type: 'failed'; refId: string; error: string }
  | {
      type: 'vote'
      refId: string
      pollId: string
      from: string
      index: number
      option: string
      messageId: string
      timestamp?: number
    }
  | {
      type: 'message'
      from: string
      text: string
      quotedId?: string | null
      messageId: string
      media?: boolean
      fromMe?: boolean
      timestamp?: number
    }

export async function POST(request: NextRequest) {
  const raw = await request.text()
  if (!verifySignature(raw, request.headers.get('x-wa-signature'))) {
    return NextResponse.json({ error: 'Invalid signature' }, { status: 401 })
  }

  let evt: WebhookEvent
  try {
    evt = JSON.parse(raw)
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
  }

  try {
    if (evt.type === 'sent' || evt.type === 'failed') {
      // A reply typed in the Chats panel: its chat row gets the WhatsApp id, or is marked as not sent
      if (typeof evt.refId === 'string' && evt.refId.startsWith(CHAT_REF)) {
        const id = evt.refId.slice(CHAT_REF.length)
        if (evt.type === 'sent') {
          // the phone's own copy of this message may have arrived first: keep only our row
          if (evt.messageId) await prisma.whatsAppChat.deleteMany({ where: { waMessageId: evt.messageId, id: { not: id } } })
          await prisma.whatsAppChat.updateMany({ where: { id }, data: { waMessageId: evt.messageId || null } }).catch(() => null)
        }
        else {
          const row = await prisma.whatsAppChat.findUnique({ where: { id }, select: { body: true } })
          if (row && !row.body.startsWith(NOT_SENT))
            await prisma.whatsAppChat.update({ where: { id }, data: { body: `${NOT_SENT} ${String(evt.error || '').slice(0, 120)}
${row.body}` } })
        }
        return NextResponse.json({ ok: true })
      }
      // updateMany: an unknown refId (e.g. a deleted order) is simply ignored
      await prisma.whatsAppMessage.updateMany({
        where: { id: evt.refId },
        data:
          evt.type === 'sent'
            ? { status: 'SENT', waMessageId: evt.messageId, sentAt: new Date(), error: null, scheduledFor: null }
            : { status: 'FAILED', error: String(evt.error || 'Unknown error').slice(0, 500) },
      })
      // Order history: sent / failed
      const logged = await prisma.whatsAppMessage.findUnique({ where: { id: evt.refId }, select: { orderNo: true, kind: true } })
      if (logged) {
        await logOrder({
          orderNo: logged.orderNo,
          action: evt.type === 'sent' ? 'whatsapp_sent' : 'whatsapp_failed',
          message:
            evt.type === 'sent'
              ? `WhatsApp ${WA_KIND_WORDS[logged.kind] || 'message'} sent${evt.poll ? ' (with Confirm / Cancel poll)' : ''}`
              : `WhatsApp ${WA_KIND_WORDS[logged.kind] || 'message'} failed: ${String(evt.error || 'Unknown error').slice(0, 200)}`,
          actor: WHATSAPP,
          details: { kind: logged.kind, ...(evt.type === 'failed' ? { error: String(evt.error || '') } : { messageId: evt.messageId }) },
        })
      }
      if (evt.type === 'sent') {
        const msg = await prisma.whatsAppMessage.findUnique({ where: { id: evt.refId } })
        if (msg) {
          await logChat({ phone: msg.phone, direction: 'OUT', body: msg.body, orderNo: msg.orderNo, waMessageId: evt.messageId })
          if (evt.poll) {
            const body = `📊 ${evt.poll.question}\n${evt.poll.options.map((o) => `○ ${o}`).join('\n')}`
            await logChat({ phone: msg.phone, direction: 'OUT', body, orderNo: msg.orderNo, waMessageId: evt.poll.id })
          }
          if (evt.pollError) console.warn(`WhatsApp poll for #${msg.orderNo} not sent: ${evt.pollError}`)
        }
      }
      return NextResponse.json({ ok: true })
    }

    if (evt.type === 'vote') {
      const phone = String(evt.from || '').replace(/\D/g, '')
      const msg = await prisma.whatsAppMessage.findUnique({ where: { id: evt.refId } })
      // The poll's order: only its own customer's vote counts
      const orderNo = msg && msg.kind === 'ORDER_CONFIRM' && msg.phone === phone ? msg.orderNo : null
      const at = evt.timestamp ? new Date(evt.timestamp * 1000) : undefined
      const response = responseForOption(evt.index)

      // The first answer is final: a later change only shows up in the chat
      const result = orderNo && response ? await applyCustomerResponse(orderNo, response) : null
      const body =
        evt.index < 0
          ? '📊 Took back their vote (the order keeps its answer)'
          : `📊 Voted: ${evt.option}${result === 'locked' ? ' (changed later, ignored: the first answer stays)' : ''}`
      await logChat({ phone, direction: 'IN', body, orderNo, waMessageId: evt.messageId, at })
      return NextResponse.json({ ok: true, matched: Boolean(orderNo), orderNo, response, result })
    }

    if (evt.type === 'message') {
      const phone = String(evt.from || '').replace(/\D/g, '')
      const text = String(evt.text || '')
      if (!phone || !text) return NextResponse.json({ ok: true, matched: false })
      const at = evt.timestamp ? new Date(evt.timestamp * 1000) : undefined

      // Typed on the business phone: only goes into the chat
      if (evt.fromMe) {
        await logChat({ phone, direction: 'OUT', body: text, manual: true, waMessageId: evt.messageId, at })
        return NextResponse.json({ ok: true, logged: true })
      }

      // STOP / START: no more automatic messages to this customer, or allow them again
      if (!evt.media && (isStopMessage(text) || isStartMessage(text))) {
        await logChat({ phone, direction: 'IN', body: text, waMessageId: evt.messageId, at })
        await setOptOut(phone, isStopMessage(text))
        return NextResponse.json({ ok: true, optedOut: isStopMessage(text) })
      }

      const reply = evt.media ? null : parseReply(text)
      const orderNo = reply ? await findOrderForReply(phone, evt.quotedId || null, reply.orderNo) : null
      await logChat({ phone, direction: 'IN', body: text, orderNo, waMessageId: evt.messageId, at })
      if (!reply) return NextResponse.json({ ok: true, matched: false })

      if (!orderNo) return NextResponse.json({ ok: true, matched: false })

      // First answer is final; the same answer again (or a repeated webhook) sends no second thank-you
      const result = await applyCustomerResponse(orderNo, reply.response)
      return NextResponse.json({ ok: true, matched: true, orderNo, response: reply.response, result })
    }

    return NextResponse.json({ ok: true, ignored: true })
  } catch (error: any) {
    console.error('WhatsApp webhook error:', error)
    // 500 makes wa-service retry
    return NextResponse.json({ error: error.message || 'Webhook failed' }, { status: 500 })
  }
}
