import prisma from '@/lib/prisma'
import { darazSeller } from '@/lib/daraz'
import { logOrder, ordersOf, orderRef } from '@/lib/orderLog'
import { DARAZ, salesForDarazOrder, DarazLine } from '@/lib/darazSync'

// Daraz return requests (Reverse Order API): why each item came back. Needs the "Reverse Order" permission.
// Saved on the inbox order (returnInfo) and noted once in our order's history.

export interface ReturnLine {
  sku: string | null
  name: string | null
  reason: string
  status: string | null
  refund: number | null
}

export interface ReturnInfo {
  reverseOrderId: string | null
  type: string | null // e.g. return / cancel / failed delivery
  lines: ReturnLine[]
  source: 'reverse' | 'order' // from the Reverse Order API, or the reason on the order items
  updatedAt: string
}

const text = (v: unknown) => (v == null ? '' : String(v).trim())
const num = (v: unknown) => {
  const n = parseFloat(String(v ?? '').replace(/,/g, ''))
  return Number.isFinite(n) ? n : null
}

function infoOf(r: any): ReturnInfo {
  const lines: any[] = r.reverse_order_lines || r.reverseOrderLines || r.lines || []
  return {
    reverseOrderId: text(r.reverse_order_id) || null,
    type: text(r.request_type) || text(r.reverse_type) || null,
    lines: lines.map((l) => ({
      sku: text(l.seller_sku_id) || text(l.product?.product_sku) || text(l.sku) || null,
      name: text(l.product?.product_name) || text(l.product_name) || null,
      reason: text(l.reason_text) || text(l.reason) || text(l.reason_name) || text(l.reason_code) || 'No reason given',
      status: text(l.reverse_status) || text(l.ofc_status) || text(l.status) || null,
      refund: num(l.refund_amount),
    })),
    source: 'reverse',
    updatedAt: new Date().toISOString(),
  }
}

// Reason Daraz put on the order items themselves (cancel / failed delivery), when there is no return request
export function reasonFromItems(raw: any): ReturnInfo | null {
  const items: any[] = raw?.items || []
  const lines = items
    .filter((i) => text(i.reason) || text(i.reason_detail))
    .map((i) => ({
      sku: text(i.sku) || null,
      name: text(i.name) || null,
      reason: [text(i.reason), text(i.reason_detail)].filter(Boolean).join(' · '),
      status: text(i.status) || null,
      refund: null,
    }))
  return lines.length ? { reverseOrderId: null, type: null, lines, source: 'order', updatedAt: new Date().toISOString() } : null
}

// Pull Daraz return requests (newest pages first) and save them on the inbox orders
export async function syncDarazReturns(maxPages = 10): Promise<{ requests: number; saved: number; errors: string[] }> {
  const out = { requests: 0, saved: 0, errors: [] as string[] }
  const PAGE = 50
  for (let page = 1; page <= maxPages; page++) {
    let list: any[] = []
    try {
      const json = await darazSeller('/reverse/getreverseordersforseller', { page_size: PAGE, page_no: page })
      list = json?.result?.items || json?.data?.items || json?.data?.list || (Array.isArray(json?.data) ? json.data : [])
    } catch (e: any) {
      out.errors.push(`returns: ${e.message}`)
      break
    }
    out.requests += list.length
    for (const r of list) {
      const darazOrderId = text(r.trade_order_id) || text(r.order_id)
      if (!darazOrderId) continue
      const row = await prisma.darazOrder.findUnique({ where: { darazOrderId }, select: { returnInfo: true } })
      if (!row) continue
      const info = infoOf(r)
      const before = row.returnInfo as unknown as ReturnInfo | null
      await prisma.darazOrder.update({ where: { darazOrderId }, data: { returnInfo: info as any } })
      out.saved += 1
      // first time we learn the reason → our order's history
      if (!before || before.source !== 'reverse') {
        const sales = await salesForDarazOrder(darazOrderId)
        if (sales.length) {
          const reasons = Array.from(new Set(info.lines.map((l) => l.reason))).join(' · ')
          await logOrder(
            ordersOf(sales).map((rows) => ({
              ...orderRef(rows),
              action: 'daraz_return',
              message: `Daraz return reason: ${reasons}`,
              actor: DARAZ,
              details: info as any,
            }))
          )
        }
      }
    }
    if (list.length < PAGE) break
  }
  return out
}

// Return reasons, counted (for the Returns view): by reason, and by product
export function returnSummary(rows: { items: unknown; returnInfo: unknown; raw?: unknown }[]) {
  const byReason = new Map<string, number>()
  const byProduct = new Map<string, { name: string; count: number }>()
  for (const r of rows) {
    const info = (r.returnInfo as ReturnInfo | null) || reasonFromItems(r.raw)
    const lines = info?.lines.length ? info.lines : [{ reason: 'Reason not known yet', sku: null, name: null } as ReturnLine]
    for (const l of lines) byReason.set(l.reason, (byReason.get(l.reason) || 0) + 1)
    for (const it of (r.items as DarazLine[]) || []) {
      const p = byProduct.get(it.sku) || { name: it.name, count: 0 }
      p.count += it.quantity
      byProduct.set(it.sku, p)
    }
  }
  return {
    reasons: Array.from(byReason.entries())
      .map(([reason, count]) => ({ reason, count }))
      .sort((a, b) => b.count - a.count),
    products: Array.from(byProduct.entries())
      .map(([sku, p]) => ({ sku, name: p.name, count: p.count }))
      .sort((a, b) => b.count - a.count),
  }
}
