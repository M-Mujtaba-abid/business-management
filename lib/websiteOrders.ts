import crypto from 'crypto'
import prisma from '@/lib/prisma'
import { sendOwnerMessage } from '@/lib/whatsapp'
import { getReportSettings } from '@/lib/dailyReport'
import { appLink } from '@/lib/leopards'

// Website Inbox: orders from fancystore.store.
//  - The store POSTs each new order (and later status changes) to /api/website/orders.
//  - As a fallback, "Sync" pulls recent orders from the store (/api/integration/orders).
//  - Owners get a WhatsApp alert with the product names the first time an order arrives.
//  - Pressing Add in the inbox opens the order form pre-filled; the customer's WhatsApp
//    confirmation goes out when that order is saved (normal order flow).
// Env: WEBSITE_STORE_SECRET (same value as BUSINESS_MANAGER_SECRET on the store),
//      WEBSITE_STORE_API (store backend base URL, e.g. https://api.fancystore.store) for Sync.

const SECRET = process.env.WEBSITE_STORE_SECRET || ''
const STORE_API = (process.env.WEBSITE_STORE_API || '').replace(/\/$/, '')
const LAST_SYNC_KEY = 'website.lastSync'

export const websiteEnabled = () => Boolean(SECRET)
export const websiteSyncEnabled = () => Boolean(SECRET && STORE_API)

// Our order ID for a store order (Sale.externalOrderId)
export const websiteRef = (storeOrderId: number) => `FS-${storeOrderId}`

export interface WebsiteLine {
  productId: number | null
  variantId: number | null
  name: string
  variant: string | null
  sku: string | null
  quantity: number
  price: number
  image: string | null
}

// Key for remembering cost / category / supplier of a store product (DarazSkuLink table, "web:" prefix)
export const webSku = (l: Pick<WebsiteLine, 'productId' | 'variantId'>) => `web:${l.productId ?? 0}:${l.variantId ?? 0}`

// Header secret check (timing-safe)
export function storeSecretOk(given: string | null): boolean {
  if (!SECRET || !given) return false
  const a = Buffer.from(given)
  const b = Buffer.from(SECRET)
  return a.length === b.length && crypto.timingSafeEqual(a, b)
}

const text = (v: unknown) => (v == null ? '' : String(v).trim())
const num = (v: unknown) => {
  const n = parseFloat(String(v ?? '').replace(/,/g, ''))
  return Number.isFinite(n) ? n : 0
}
const intOrNull = (v: unknown) => {
  const n = parseInt(String(v ?? ''), 10)
  return Number.isFinite(n) ? n : null
}
const rs = (n: number) => `Rs ${Math.round(n).toLocaleString('en-PK')}`

// One store order (shape sent by the store's utils/businessManager.js) → our row
function normalize(o: any) {
  const storeOrderId = intOrNull(o?.id)
  if (!storeOrderId) return null
  const items: WebsiteLine[] = (Array.isArray(o.items) ? o.items : []).map((i: any) => ({
    productId: intOrNull(i.productId),
    variantId: intOrNull(i.variantId),
    name: text(i.name) || 'Product',
    variant: text(i.variant) || null,
    sku: text(i.sku) || null,
    quantity: Math.max(1, intOrNull(i.quantity) || 1),
    price: num(i.price),
    image: text(i.image) || null,
  }))
  const orderedAt = new Date(o.createdAt || Date.now())
  return {
    storeOrderId,
    status: text(o.status).toLowerCase() || 'pending',
    orderedAt: isNaN(orderedAt.getTime()) ? new Date() : orderedAt,
    customerName: text(o.fullName) || 'Customer',
    phone: text(o.phoneNumber) || null,
    email: text(o.email) || null,
    address: [text(o.address), text(o.postalCode)].filter(Boolean).join(', '),
    city: text(o.city),
    items: items as any,
    subtotal: num(o.subtotal),
    discount: num(o.discountAmount),
    shippingFee: num(o.shippingFee),
    total: num(o.totalAmount),
    paymentMethod: text(o.paymentMethod) || null,
    couponCode: text(o.couponCode) || null,
    raw: o,
  }
}

// Save (create or update) one store order. Returns whether it was new.
export async function saveWebsiteOrder(o: any): Promise<{ id: string; storeOrderId: number; isNew: boolean } | null> {
  const data = normalize(o)
  if (!data) return null
  const before = await prisma.websiteOrder.findUnique({ where: { storeOrderId: data.storeOrderId }, select: { id: true } })
  const row = await prisma.websiteOrder.upsert({
    where: { storeOrderId: data.storeOrderId },
    create: data,
    update: data,
    select: { id: true, storeOrderId: true },
  })
  return { ...row, isNew: !before }
}

// WhatsApp alert to the owners (report recipients), once per order
export async function alertOwners(id: string): Promise<{ sent: number; errors: string[] }> {
  const out = { sent: 0, errors: [] as string[] }
  const row = await prisma.websiteOrder.findUnique({ where: { id } })
  if (!row || row.notifiedAt) return out
  const { recipients } = await getReportSettings()
  if (!recipients.length) return out
  const items = (row.items as unknown as WebsiteLine[]) || []
  const lines = items.map((i) => `• ${i.name}${i.variant ? ` (${i.variant})` : ''} × ${i.quantity} — ${rs(i.price * i.quantity)}`)
  const link = appLink('orders')
  const msg = [
    `🛒 *New website order #${row.storeOrderId}*`,
    '',
    ...lines,
    '',
    `Total: *${rs(row.total)}*${row.paymentMethod ? ` (${row.paymentMethod})` : ''}`,
    `Customer: ${row.customerName}${row.city ? `, ${row.city}` : ''}`,
    '',
    `Open the Website Inbox and press Add.${link ? `\n${link}` : ''}`,
  ].join('\n')
  // mark first, so two webhooks at the same time do not both alert
  const claimed = await prisma.websiteOrder.updateMany({ where: { id, notifiedAt: null }, data: { notifiedAt: new Date() } })
  if (!claimed.count) return out
  for (const r of recipients) {
    const err = await sendOwnerMessage(r.phone, msg)
    if (err) out.errors.push(`${r.name || r.phone}: ${err}`)
    else out.sent += 1
  }
  return out
}

// Save + alert (webhook and sync)
export async function receiveWebsiteOrder(o: any) {
  const saved = await saveWebsiteOrder(o)
  if (!saved) return null
  // only alert for live orders (not one that arrives already cancelled)
  const row = await prisma.websiteOrder.findUnique({ where: { id: saved.id }, select: { status: true } })
  const alert = row && !['cancelled', 'returned'].includes(row.status) ? await alertOwners(saved.id) : null
  return { ...saved, alert }
}

export async function lastWebsiteSync(): Promise<string | null> {
  const row = await prisma.appSetting.findUnique({ where: { key: LAST_SYNC_KEY } })
  return row?.value || null
}

// Fallback: pull orders changed since the last sync (or the last 7 days) from the store
export async function syncWebsiteOrders(): Promise<{ received: number; added: number; errors: string[] }> {
  const out = { received: 0, added: 0, errors: [] as string[] }
  if (!websiteSyncEnabled()) return out
  const startedAt = new Date()
  const last = await lastWebsiteSync()
  const since = last ? new Date(new Date(last).getTime() - 60 * 60 * 1000) : new Date(Date.now() - 7 * 86400_000)
  let orders: any[] = []
  try {
    const res = await fetch(`${STORE_API}/api/integration/orders?since=${encodeURIComponent(since.toISOString())}`, {
      headers: { 'x-store-secret': SECRET },
      signal: AbortSignal.timeout(15000),
      cache: 'no-store',
    })
    if (!res.ok) throw new Error(`store answered HTTP ${res.status}`)
    orders = (await res.json())?.orders || []
  } catch (e: any) {
    out.errors.push(`website: ${e?.name === 'TimeoutError' ? 'store did not answer in time' : e?.message || e}`)
    return out
  }
  for (const o of orders) {
    try {
      const r = await receiveWebsiteOrder(o)
      if (!r) continue
      out.received += 1
      if (r.isNew) out.added += 1
      if (r.alert?.errors.length) out.errors.push(...r.alert.errors)
    } catch (e: any) {
      out.errors.push(`order ${o?.id}: ${e?.message || e}`)
    }
  }
  await prisma.appSetting.upsert({ where: { key: LAST_SYNC_KEY }, create: { key: LAST_SYNC_KEY, value: startedAt.toISOString() }, update: { value: startedAt.toISOString() } })
  return out
}
