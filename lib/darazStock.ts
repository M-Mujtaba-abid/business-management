import prisma from '@/lib/prisma'
import { darazSeller } from '@/lib/daraz'

// Inventory ↔ Daraz stock. An inventory item linked to a Daraz seller SKU sends its stock to Daraz
// (Product Management permission), so Daraz never sells what we no longer have.

export interface DarazProductSku {
  sellerSku: string
  name: string
  variation: string | null
  quantity: number | null
  price: number | null
  status: string | null
  image: string | null
}

const text = (v: unknown) => (v == null ? '' : String(v).trim())
const num = (v: unknown) => {
  const n = parseFloat(String(v ?? '').replace(/,/g, ''))
  return Number.isFinite(n) ? n : null
}
const xml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

// All our Daraz listings, one row per SKU
export async function listDarazProducts(): Promise<DarazProductSku[]> {
  const out: DarazProductSku[] = []
  const LIMIT = 50
  for (let page = 0; page < 40; page++) {
    const json = await darazSeller('/products/get', { filter: 'all', offset: page * LIMIT, limit: LIMIT })
    const products: any[] = json?.data?.products || []
    for (const p of products) {
      const name = text(p.attributes?.name) || text(p.name)
      for (const s of p.skus || []) {
        const sellerSku = text(s.SellerSku) || text(s.seller_sku)
        if (!sellerSku) continue
        const variation = [s.color_family, s.size, s.Variation].map(text).filter(Boolean).join(' · ')
        out.push({
          sellerSku,
          name,
          variation: variation || null,
          quantity: num(s.quantity ?? s.Available ?? s.sellableStock),
          price: num(s.special_price) || num(s.price),
          status: text(s.Status) || text(p.status) || null,
          image: (Array.isArray(s.Images) ? text(s.Images[0]) : '') || (Array.isArray(p.images) ? text(p.images[0]) : '') || null,
        })
      }
    }
    if (products.length < LIMIT) break
  }
  return out
}

export interface StockPushResult {
  sent: number
  items: { id: string; name: string; sku: string; qty: number; ok: boolean; error?: string }[]
}

// Send our stock (in stock count) to Daraz for the linked items (all linked, or only the given ids)
export async function pushStockToDaraz(itemIds?: string[]): Promise<StockPushResult> {
  const items = await prisma.inventoryItem.findMany({
    where: { darazSku: { not: null }, active: true, ...(itemIds?.length ? { id: { in: itemIds } } : {}) },
    select: { id: true, name: true, darazSku: true, stockQty: true },
  })
  const result: StockPushResult = { sent: 0, items: [] }
  // Daraz takes up to 20 SKUs per call
  for (let i = 0; i < items.length; i += 20) {
    const batch = items.slice(i, i + 20)
    const payload =
      '<?xml version="1.0" encoding="UTF-8" ?><Request><Product><Skus>' +
      batch.map((it) => `<Sku><SellerSku>${xml(it.darazSku!)}</SellerSku><Quantity>${Math.max(0, it.stockQty)}</Quantity></Sku>`).join('') +
      '</Skus></Product></Request>'
    try {
      const json = await darazSeller('/product/price_quantity/update', { payload }, 'POST')
      // per-SKU problems come back in "detail"
      const bad = new Map<string, string>()
      for (const d of json?.detail || json?.data?.detail || []) {
        const sku = text(d.seller_sku || d.SellerSku)
        if (sku) bad.set(sku, text(d.message) || 'refused')
      }
      for (const it of batch) {
        const err = bad.get(it.darazSku!)
        if (!err) {
          await prisma.inventoryItem.update({ where: { id: it.id }, data: { darazQty: Math.max(0, it.stockQty), darazSyncedAt: new Date() } })
          result.sent += 1
        }
        result.items.push({ id: it.id, name: it.name, sku: it.darazSku!, qty: it.stockQty, ok: !err, error: err })
      }
    } catch (e: any) {
      for (const it of batch) result.items.push({ id: it.id, name: it.name, sku: it.darazSku!, qty: it.stockQty, ok: false, error: e.message })
    }
  }
  return result
}
