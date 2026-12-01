import type { Sale } from '@prisma/client'
import prisma from '@/lib/prisma'
import { darazSeller, loadToken, darazEnabled } from '@/lib/daraz'
import { changeParcelStatus } from '@/lib/orderStatus'
import { logOrder, ordersOf, orderRef, Actor } from '@/lib/orderLog'

// Daraz Inbox sync: pull new / changed Daraz orders into DarazOrder, and move the orders already added
// to our list along (Daraz "shipped" → Dispatched, "delivered" → Delivered). Returns / cancels are only
// noted in the order history; marking them stays manual, like Leopards.

export const DARAZ: Actor = { source: 'DARAZ', name: 'Daraz' }
const LAST_SYNC_KEY = 'daraz.lastSync'
const FIRST_SYNC_DAYS = 30
const PAGE = 100
const MAX_PAGES = 20

export interface DarazLine {
  sku: string
  name: string
  variation: string | null
  image: string | null
  price: number // item price per unit
  paid: number // what the customer paid per unit (after vouchers)
  quantity: number
  status: string
}

export interface SyncResult {
  configured: boolean
  connected: boolean
  fetched: number
  created: number
  updated: number
  moved: number // our orders moved to Dispatched / Delivered
  since: string | null
  errors: string[]
}

const num = (v: unknown) => {
  const n = parseFloat(String(v ?? '').replace(/,/g, ''))
  return Number.isFinite(n) ? n : 0
}
const text = (v: unknown) => (v == null ? '' : String(v).trim())

// Daraz dates look like "2026-11-20 16:39:02 +0500"
export function parseDarazDate(v: unknown): Date | null {
  const s = text(v)
  if (!s) return null
  const m = s.match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})\s*([+-])(\d{2}):?(\d{2})$/)
  const d = m ? new Date(`${m[1]}T${m[2]}${m[3]}${m[4]}:${m[5]}`) : new Date(s)
  return isNaN(d.getTime()) ? null : d
}

// ISO with Pakistan offset, the format Daraz wants for update_after
const darazTime = (d: Date) => new Date(d.getTime() + 5 * 3600_000).toISOString().replace(/\.\d{3}Z$/, '+05:00')

const cleanPhone = (v: unknown) => {
  const s = text(v)
  if (!s || s.includes('*')) return null // masked by Daraz
  const digits = s.replace(/\D/g, '')
  return digits.length >= 10 ? digits : null
}

// Daraz lists every unit as its own item: same SKU + price → one line with a quantity
function groupItems(items: any[]): DarazLine[] {
  const lines = new Map<string, DarazLine>()
  for (const it of items) {
    if (['canceled', 'cancelled'].includes(text(it.status).toLowerCase()) && items.some((x) => !['canceled', 'cancelled'].includes(text(x.status).toLowerCase()))) {
      continue // a cancelled unit inside an order that still goes ahead
    }
    const sku = text(it.sku) || text(it.shop_sku) || text(it.name)
    const price = num(it.item_price)
    const key = `${sku}|${price}`
    const line = lines.get(key)
    if (line) line.quantity += 1
    else
      lines.set(key, {
        sku,
        name: text(it.name),
        variation: text(it.variation) || null,
        image: text(it.product_main_image) || null,
        price,
        paid: num(it.paid_price),
        quantity: 1,
        status: text(it.status).toLowerCase(),
      })
  }
  return Array.from(lines.values())
}

function orderData(o: any, items: any[]) {
  const a = o.address_shipping || {}
  const lines = groupItems(items)
  const name = [text(o.customer_first_name) || text(a.first_name), text(o.customer_last_name) || text(a.last_name)].filter(Boolean).join(' ')
  const address = Array.from(new Set([a.address1, a.address2, a.address3, a.address4, a.address5].map(text).filter(Boolean))).join(', ')
  const status = text(Array.isArray(o.statuses) ? o.statuses[0] : o.status).toLowerCase() || 'unknown'
  return {
    status,
    orderedAt: parseDarazDate(o.created_at) || new Date(),
    darazUpdatedAt: parseDarazDate(o.updated_at),
    customerName: name || 'Daraz customer',
    phone: cleanPhone(a.phone) || cleanPhone(a.phone2),
    address: address || text(a.city) || '-',
    city: text(a.city) || text(a.address3) || 'General',
    items: lines as any,
    total: Math.round(lines.reduce((s, l) => s + l.price * l.quantity, 0) * 100) / 100,
    shippingFee: num(o.shipping_fee),
    paymentMethod: text(o.payment_method) || null,
    raw: { order: o, items } as any,
  }
}

// Daraz order statuses in words
export const DARAZ_STATUS_WORDS: Record<string, string> = {
  unpaid: 'Unpaid',
  pending: 'Pending',
  packed: 'Packed',
  ready_to_ship: 'Ready to ship',
  ready_to_ship_pending: 'Ready to ship',
  shipped: 'Shipped',
  delivered: 'Delivered',
  failed: 'Delivery failed',
  failed_delivery: 'Delivery failed',
  returned: 'Returned',
  shipped_back: 'Shipped back',
  shipped_back_success: 'Returned to seller',
  canceled: 'Cancelled',
  cancelled: 'Cancelled',
  lost_by_3pl: 'Lost by courier',
  damaged_by_3pl: 'Damaged by courier',
}
export const darazStatusWord = (s: string) => DARAZ_STATUS_WORDS[s] || s.replace(/_/g, ' ')

// Our order(s) carrying this Daraz order ID
export async function salesForDarazOrder(darazOrderId: string): Promise<Sale[]> {
  return prisma.sale.findMany({ where: { externalOrderId: { equals: darazOrderId, mode: 'insensitive' } }, orderBy: { createdAt: 'asc' } })
}

// Daraz changed the status of an order we already have: note it, and move Dispatched / Delivered along
async function followStatus(darazOrderId: string, status: string, at: Date): Promise<boolean> {
  const sales = await salesForDarazOrder(darazOrderId)
  if (!sales.length) return false
  await logOrder(
    ordersOf(sales).map((rows) => ({
      ...orderRef(rows),
      action: 'daraz_status',
      message: `Daraz: ${darazStatusWord(status)}`,
      actor: DARAZ,
      details: { status, darazOrderId },
      at,
    }))
  )
  let moved = false
  for (const rows of ordersOf(sales)) {
    const current = rows[0].status
    if (status === 'delivered' && (current === 'PACKING' || current === 'DISPATCHED')) {
      await changeParcelStatus(rows, { status: 'DELIVERED', actor: DARAZ, note: 'Daraz says delivered' })
      moved = true
    } else if (status === 'shipped' && current === 'PACKING') {
      await changeParcelStatus(rows, { status: 'DISPATCHED', actor: DARAZ, note: 'Daraz: Shipped' })
      moved = true
    }
  }
  return moved
}

// Pull Daraz orders changed since the last sync (first time: the last 30 days)
export async function syncDarazOrders(opts: { days?: number } = {}): Promise<SyncResult> {
  const result: SyncResult = { configured: darazEnabled(), connected: false, fetched: 0, created: 0, updated: 0, moved: 0, since: null, errors: [] }
  if (!result.configured) return result
  result.connected = !!(await loadToken())
  if (!result.connected) return result

  const startedAt = new Date()
  const last = await prisma.appSetting.findUnique({ where: { key: LAST_SYNC_KEY } }).catch(() => null)
  const since = opts.days
    ? new Date(Date.now() - opts.days * 86400_000)
    : last
      ? new Date(new Date(last.value).getTime() - 60 * 60_000) // 1 hour overlap
      : new Date(Date.now() - FIRST_SYNC_DAYS * 86400_000)
  result.since = since.toISOString()

  // 1) order list, page by page
  const orders: any[] = []
  for (let page = 0; page < MAX_PAGES; page++) {
    const json = await darazSeller('/orders/get', {
      update_after: darazTime(since),
      sort_by: 'updated_at',
      sort_direction: 'ASC',
      offset: page * PAGE,
      limit: PAGE,
    })
    const list: any[] = json?.data?.orders || []
    orders.push(...list)
    if (list.length < PAGE) break
  }
  result.fetched = orders.length
  if (!orders.length) {
    await saveLastSync(startedAt)
    return result
  }

  // 2) their items, 50 orders per call
  const itemsByOrder = new Map<string, any[]>()
  for (let i = 0; i < orders.length; i += 50) {
    const ids = orders.slice(i, i + 50).map((o) => Number(o.order_id))
    try {
      const json = await darazSeller('/orders/items/get', { order_ids: JSON.stringify(ids) })
      for (const row of json?.data || []) itemsByOrder.set(String(row.order_id), row.order_items || [])
    } catch (e: any) {
      result.errors.push(`items: ${e.message}`)
    }
  }

  // 3) save, and follow status changes of orders we already added
  for (const o of orders) {
    const darazOrderId = String(o.order_id)
    try {
      const data = orderData(o, itemsByOrder.get(darazOrderId) || [])
      const prev = await prisma.darazOrder.findUnique({ where: { darazOrderId }, select: { status: true } })
      await prisma.darazOrder.upsert({ where: { darazOrderId }, create: { darazOrderId, ...data }, update: data })
      if (prev) result.updated += 1
      else result.created += 1
      if (prev && prev.status !== data.status) {
        if (await followStatus(darazOrderId, data.status, data.darazUpdatedAt || new Date())) result.moved += 1
      }
    } catch (e: any) {
      result.errors.push(`${darazOrderId}: ${e.message}`)
    }
  }

  await saveLastSync(startedAt)
  return result
}

async function saveLastSync(at: Date) {
  const value = at.toISOString()
  await prisma.appSetting.upsert({ where: { key: LAST_SYNC_KEY }, update: { value }, create: { key: LAST_SYNC_KEY, value } })
}

export async function lastDarazSync(): Promise<string | null> {
  const row = await prisma.appSetting.findUnique({ where: { key: LAST_SYNC_KEY } }).catch(() => null)
  return row?.value || null
}
