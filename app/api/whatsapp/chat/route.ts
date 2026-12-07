import { NextRequest, NextResponse } from 'next/server'
import prisma from '@/lib/prisma'
import { toWaPhone, sendChatReply } from '@/lib/whatsapp'
import { requestActor } from '@/lib/orderLog'

export const dynamic = 'force-dynamic'

const MAX_MESSAGES = 300

// GET ?phone=03001234567  → the conversation with that customer (oldest first)
// GET (no phone)          → recent conversations, newest first, for the WhatsApp page
export async function GET(request: NextRequest) {
  try {
    const raw = request.nextUrl.searchParams.get('phone')

    // GET ?waiting=1 → how many customers wrote last (last 7 days): the sidebar badge
    if (request.nextUrl.searchParams.get('waiting')) {
      const rows = await prisma.$queryRaw<{ n: bigint }[]>`
        SELECT COUNT(*) AS n FROM (
          SELECT DISTINCT ON (c."phone") c."direction"
          FROM "WhatsAppChat" c
          WHERE c."createdAt" > NOW() - INTERVAL '7 days'
          ORDER BY c."phone", c."createdAt" DESC
        ) last WHERE last."direction" = 'IN'
      `
      return NextResponse.json({ waiting: Number(rows[0]?.n || 0) })
    }

    if (raw) {
      const phone = toWaPhone(raw)
      if (!phone) return NextResponse.json({ error: 'Invalid phone number.' }, { status: 400 })
      const latest = await prisma.whatsAppChat.findMany({
        where: { phone },
        orderBy: { createdAt: 'desc' },
        take: MAX_MESSAGES,
        select: { id: true, direction: true, body: true, orderNo: true, manual: true, createdAt: true },
      })
      const optedOut = Boolean(await prisma.whatsAppOptOut.findUnique({ where: { phone } }))
      return NextResponse.json({ phone, optedOut, messages: latest.reverse() })
    }

    // Last message of each conversation
    const last = await prisma.$queryRaw<
      { phone: string; body: string; direction: 'IN' | 'OUT'; createdAt: Date; total: bigint }[]
    >`
      SELECT DISTINCT ON (c."phone") c."phone", c."body", c."direction", c."createdAt",
             COUNT(*) OVER (PARTITION BY c."phone") AS total
      FROM "WhatsAppChat" c
      ORDER BY c."phone", c."createdAt" DESC
    `
    last.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
    const top = last.slice(0, 100)

    // Customer name and latest order for each number
    const msgs = await prisma.whatsAppMessage.findMany({
      where: { phone: { in: top.map((c) => c.phone) } },
      orderBy: { createdAt: 'desc' },
      distinct: ['phone'],
      select: { phone: true, orderNo: true },
    })
    const orderByPhone = new Map(msgs.map((m) => [m.phone, m.orderNo]))
    const sales = await prisma.sale.findMany({
      where: { orderNo: { in: msgs.map((m) => m.orderNo) } },
      orderBy: { createdAt: 'asc' },
      select: { orderNo: true, customerName: true, customerPhone: true, productName: true, quantity: true },
    })
    const saleByNo = new Map<number | null, (typeof sales)[number]>()
    const productsByNo = new Map<number | null, string[]>()
    for (const s of sales) {
      if (!saleByNo.has(s.orderNo)) saleByNo.set(s.orderNo, s)
      productsByNo.set(s.orderNo, [...(productsByNo.get(s.orderNo) || []), `${s.productName}${s.quantity > 1 ? ` ×${s.quantity}` : ''}`])
    }
    const stopped = new Set(
      (await prisma.whatsAppOptOut.findMany({ where: { phone: { in: top.map((c) => c.phone) } }, select: { phone: true } })).map(
        (o) => o.phone,
      ),
    )

    return NextResponse.json({
      conversations: top.map((c) => {
        const orderNo = orderByPhone.get(c.phone) ?? null
        const sale = orderNo ? saleByNo.get(orderNo) : undefined
        return {
          phone: c.phone,
          customerPhone: sale?.customerPhone || `+${c.phone}`,
          customerName: sale?.customerName || null,
          products: (orderNo ? productsByNo.get(orderNo) : null)?.join(', ') || null,
          orderNo,
          lastBody: c.body,
          lastDirection: c.direction,
          lastAt: c.createdAt,
          total: Number(c.total),
          optedOut: stopped.has(c.phone),
        }
      }),
    })
  } catch (error: any) {
    console.error('WhatsApp chat GET error:', error)
    return NextResponse.json({ error: error.message || 'Could not load the chat' }, { status: 500 })
  }
}

// POST { phone, text } → a reply typed in the Chats panel, sent from the business WhatsApp
export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => ({}))
  const phone = toWaPhone(body.phone)
  const text = String(body.text || '').trim()
  if (!phone) return NextResponse.json({ error: 'Invalid phone number.' }, { status: 400 })
  if (!text || text.length > 4000) return NextResponse.json({ error: 'Type a message (up to 4000 characters).' }, { status: 400 })
  const actor = await requestActor(request)
  // Saved first, so the sent / failed webhook can find it
  const row = await prisma.whatsAppChat.create({
    data: { phone, direction: 'OUT', body: text, orderNo: Number.isFinite(body.orderNo) ? body.orderNo : null },
    select: { id: true, direction: true, body: true, orderNo: true, manual: true, createdAt: true },
  })
  const error = await sendChatReply(row.id, phone, text)
  if (error) {
    await prisma.whatsAppChat.delete({ where: { id: row.id } }).catch(() => null)
    return NextResponse.json({ error }, { status: 502 })
  }
  console.log(`WhatsApp reply to ${phone} by ${actor?.name || 'someone'}`)
  return NextResponse.json({ message: row })
}
