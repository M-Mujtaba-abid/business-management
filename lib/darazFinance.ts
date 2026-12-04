import type { Sale } from '@prisma/client'
import prisma from '@/lib/prisma'
import { darazSeller, loadToken, darazEnabled } from '@/lib/daraz'
import { deliveredProfit, splitByWeight } from '@/lib/saleMoney'
import { logOrder, ordersOf, orderRef, Actor } from '@/lib/orderLog'

// Daraz money per order, from the Daraz Finance API (transaction details).
// Saved on the order as darazMoney and only SHOWN; the Verify button copies the payout into
// receivedAmount / profit (and marks it received when Daraz has paid it). Nothing changes by itself.

export interface DarazMoneyLine {
  name: string // transaction type / fee name, e.g. "Item Price Credit", "Commission", "Payment Fee"
  amount: number // + money to us, − fee
  date: string | null
  paid: boolean
  statement: string | null
  sku: string | null
}

export interface DarazMoney {
  lines: DarazMoneyLine[]
  itemPrice: number // the credits (+)
  fees: number // the cuts (− shown as a positive number)
  payout: number // what Daraz pays for this order (sum of all lines)
  paid: boolean // every line is in a paid statement
  statement: string | null
}

export interface MoneySyncResult {
  configured: boolean
  connected: boolean
  transactions: number
  orders: number // Daraz orders with transactions
  matched: number // of them, orders in our list (saved on the order)
  errors: string[]
}

const num = (v: unknown) => {
  const n = parseFloat(String(v ?? '').replace(/,/g, ''))
  return Number.isFinite(n) ? n : 0
}
const text = (v: unknown) => (v == null ? '' : String(v).trim())
const round2 = (n: number) => Math.round(n * 100) / 100
const ymd = (d: Date) => new Date(d.getTime() + 5 * 3600_000).toISOString().slice(0, 10)

function lineOf(t: any): DarazMoneyLine {
  return {
    name: text(t.fee_name) || text(t.transaction_type) || 'Other',
    amount: num(t.amount),
    date: text(t.transaction_date) || null,
    paid: /^paid/i.test(text(t.paid_status)),
    statement: text(t.statement) || null,
    sku: text(t.seller_sku) || text(t.lazada_sku) || null,
  }
}

export function moneyOf(lines: DarazMoneyLine[]): DarazMoney {
  const itemPrice = round2(lines.filter((l) => l.amount > 0).reduce((s, l) => s + l.amount, 0))
  const fees = round2(-lines.filter((l) => l.amount < 0).reduce((s, l) => s + l.amount, 0))
  return {
    lines,
    itemPrice,
    fees,
    payout: round2(itemPrice - fees),
    paid: lines.length > 0 && lines.every((l) => l.paid),
    statement: lines.find((l) => l.statement)?.statement || null,
  }
}

// One window of transactions, page by page
async function transactions(from: Date, to: Date): Promise<any[]> {
  const out: any[] = []
  const LIMIT = 500
  for (let page = 0; page < 40; page++) {
    const json = await darazSeller('/finance/transaction/details/get', {
      start_time: ymd(from),
      end_time: ymd(to),
      offset: page * LIMIT,
      limit: LIMIT,
    })
    const list: any[] = Array.isArray(json?.data) ? json.data : json?.data?.list || []
    out.push(...list)
    if (list.length < LIMIT) break
  }
  return out
}

// Pull the last N days of Daraz transactions and save each order's money on our order
export async function syncDarazMoney(opts: { days?: number } = {}): Promise<MoneySyncResult> {
  const result: MoneySyncResult = { configured: darazEnabled(), connected: false, transactions: 0, orders: 0, matched: 0, errors: [] }
  if (!result.configured) return result
  result.connected = !!(await loadToken())
  if (!result.connected) return result

  const days = Math.min(Math.max(opts.days || 60, 1), 180)
  const rows: any[] = []
  // 30-day windows (long ranges are refused by some Daraz APIs)
  for (let end = Date.now(); end > Date.now() - days * 86400_000; end -= 30 * 86400_000) {
    const start = Math.max(end - 30 * 86400_000, Date.now() - days * 86400_000)
    try {
      rows.push(...(await transactions(new Date(start), new Date(end))))
    } catch (e: any) {
      result.errors.push(`${ymd(new Date(start))}…${ymd(new Date(end))}: ${e.message}`)
    }
  }
  result.transactions = rows.length

  const byOrder = new Map<string, DarazMoneyLine[]>()
  for (const t of rows) {
    const orderNo = text(t.order_no) || text(t.order_number) || text(t.orderNumber)
    if (!orderNo) continue // not about one order (e.g. a subscription fee)
    byOrder.set(orderNo, [...(byOrder.get(orderNo) || []), lineOf(t)])
  }
  result.orders = byOrder.size
  if (!byOrder.size) return result

  const sales = await prisma.sale.findMany({
    where: { externalOrderId: { in: Array.from(byOrder.keys()) } },
    select: { id: true, externalOrderId: true },
  })
  const now = new Date()
  const matched = new Set<string>()
  for (const s of sales) {
    const lines = byOrder.get(s.externalOrderId || '')
    if (!lines) continue
    await prisma.sale.update({ where: { id: s.id }, data: { darazMoney: moneyOf(lines) as any, darazMoneyAt: now } })
    matched.add(s.externalOrderId!)
  }
  result.matched = matched.size
  return result
}

export interface VerifyResult {
  verified: number
  received: number
  skipped: { order: string; reason: string }[]
}

// Verify button: the Daraz payout becomes the order's received amount (split over its products), profit is
// worked out again, and when Daraz has paid it the payment is marked received.
export async function verifyDarazMoney(saleIds: string[], actor: Actor): Promise<VerifyResult> {
  const result: VerifyResult = { verified: 0, received: 0, skipped: [] }
  if (!saleIds.length) return result
  const picked = await prisma.sale.findMany({ where: { id: { in: saleIds } }, select: { id: true, orderNo: true, parcelId: true } })
  // whole orders (all products of a parcel), even when only one row was picked
  const orderNos = Array.from(new Set(picked.map((p) => p.orderNo).filter((n): n is number => n != null)))
  const parcelIds = Array.from(new Set(picked.map((p) => p.parcelId).filter((n): n is string => !!n)))
  const rows: Sale[] = await prisma.sale.findMany({
    where: { OR: [{ id: { in: saleIds } }, { orderNo: { in: orderNos } }, { parcelId: { in: parcelIds } }] },
    orderBy: { createdAt: 'asc' },
  })

  for (const order of ordersOf(rows)) {
    const label = order[0].orderNo ? `#${order[0].orderNo}` : order[0].customerName
    const m = order.find((r) => r.darazMoney)?.darazMoney as unknown as DarazMoney | null
    if (!m) {
      result.skipped.push({ order: label, reason: 'no Daraz money yet' })
      continue
    }
    // Returned: what Daraz finally took from us for it (fees on the return) becomes the return loss
    if (order[0].status === 'RETURNED') {
      if (m.payout > 0) {
        result.skipped.push({ order: label, reason: 'Daraz has not settled this return yet (it still shows money to you)' })
        continue
      }
      const loss = round2(-m.payout)
      const lossShares = splitByWeight(loss, order.map((r) => r.soldPrice * r.quantity))
      await prisma.$transaction(async (tx) => {
        for (const [i, r] of order.entries()) {
          await tx.sale.update({ where: { id: r.id }, data: { returnLoss: lossShares[i], profit: -lossShares[i] } })
        }
      })
      result.verified += 1
      await logOrder({
        ...orderRef(order),
        action: 'daraz_verified',
        message: `Daraz return cost verified: Rs. ${loss.toLocaleString()} (return loss)`,
        actor,
        details: { payout: m.payout, fees: m.fees, itemPrice: m.itemPrice, statement: m.statement },
      })
      continue
    }
    if (order[0].status !== 'DELIVERED') {
      result.skipped.push({ order: label, reason: 'not delivered or returned yet' })
      continue
    }
    const shares = splitByWeight(m.payout, order.map((r) => r.soldPrice * r.quantity))
    const markPaid = m.paid && order.some((r) => r.paymentStatus === 'NOT_RECEIVED')
    const whoReceives = order.find((r) => r.receivedById)?.receivedById || null
    let marked = false
    await prisma.$transaction(async (tx) => {
      for (const [i, r] of order.entries()) {
        const data: Record<string, unknown> = {
          receivedAmount: shares[i],
          profit: round2(deliveredProfit({ ...r, receivedAmount: shares[i] })),
        }
        if (markPaid && whoReceives && r.paymentStatus === 'NOT_RECEIVED') {
          data.paymentStatus = 'RECEIVED'
          data.paymentReceivedAt = new Date()
          data.receivedById = whoReceives
          marked = true
        }
        await tx.sale.update({ where: { id: r.id }, data })
      }
    })
    result.verified += 1
    if (marked) result.received += 1
    if (markPaid && !whoReceives) result.skipped.push({ order: label, reason: 'paid by Daraz, but pick who received the money (Edit order) to mark it received' })

    await logOrder({
      ...orderRef(order),
      action: 'daraz_verified',
      message: `Daraz payout verified: Rs. ${m.payout.toLocaleString()} (fees Rs. ${m.fees.toLocaleString()})${marked ? ' · marked received' : ''}`,
      actor,
      details: { payout: m.payout, fees: m.fees, itemPrice: m.itemPrice, paid: m.paid, statement: m.statement },
    })
  }
  return result
}
