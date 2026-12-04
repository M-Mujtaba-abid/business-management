import prisma from '@/lib/prisma'
import { darazSeller, DarazError } from '@/lib/daraz'
import { uploadOrderFile, MAX_ORDER_PHOTOS, cloudinaryConfigured } from '@/lib/cloudinary'
import { logOrder, ordersOf, orderRef } from '@/lib/orderLog'
import { DARAZ, salesForDarazOrder } from '@/lib/darazSync'

// Daraz shipping label (AWB) → saved into the order's photos, so nobody has to screenshot it.
// Needs the "Order Fulfillment" permission on the Daraz app.

const text = (v: unknown) => (v == null ? '' : String(v).trim())

// Daraz order item ids of an inbox order (from the items Daraz sent)
function itemIds(raw: any): number[] {
  const items: any[] = raw?.items || []
  return Array.from(new Set(items.map((i) => Number(i.order_item_id)).filter((n) => Number.isFinite(n) && n > 0)))
}

// The label file from Daraz as a data URI (PDF; HTML label as fallback is not usable as a photo)
async function fetchLabel(ids: number[]): Promise<string> {
  const json = await darazSeller('/order/document/awb/pdf/get', { order_item_ids: JSON.stringify(ids) })
  const doc = json?.data?.document || json?.data || {}
  const file = text(doc.file)
  if (file) return `data:${text(doc.mime_type) || 'application/pdf'};base64,${file}`
  const url = text(doc.url || doc.pdf_url || json?.data?.pdf_url)
  if (url) return url
  throw new DarazError('NO_LABEL', 'Daraz did not send a label for this order (is it Ready to ship yet?).')
}

export type LabelResult = 'saved' | 'already' | 'not-added' | 'full' | 'no-items'

// Save the label of one Daraz order into our order's photos
export async function saveDarazLabel(darazOrderId: string): Promise<LabelResult> {
  if (!cloudinaryConfigured()) throw new Error('Cloudinary is not set up, so the label cannot be stored.')
  const row = await prisma.darazOrder.findUnique({ where: { darazOrderId } })
  if (!row) throw new Error('Daraz order not found')
  if (row.labelSavedAt) return 'already'
  const sales = await salesForDarazOrder(darazOrderId)
  const orderNo = sales.find((s) => s.orderNo != null)?.orderNo
  if (!orderNo) return 'not-added'
  const ids = itemIds(row.raw)
  if (!ids.length) return 'no-items'
  const have = await prisma.orderImage.count({ where: { orderNo } })
  if (have >= MAX_ORDER_PHOTOS) return 'full'

  const file = await fetchLabel(ids)
  const up = await uploadOrderFile(file)
  if (!up) throw new Error('Cloudinary is not set up')
  await prisma.orderImage.create({ data: { orderNo, url: up.url, publicId: up.publicId, width: up.width, height: up.height } })
  await prisma.darazOrder.update({ where: { darazOrderId }, data: { labelSavedAt: new Date() } })
  await logOrder(ordersOf(sales).map((rows) => ({ ...orderRef(rows), action: 'daraz_label', message: 'Daraz shipping label saved to photos', actor: DARAZ })))
  return 'saved'
}

// During sync: labels of added orders that are ready to ship / shipped and have none yet (a few per run)
export async function saveMissingLabels(limit = 8): Promise<{ saved: number; errors: string[] }> {
  const out = { saved: 0, errors: [] as string[] }
  if (!cloudinaryConfigured()) return out
  const rows = await prisma.darazOrder.findMany({
    where: { labelSavedAt: null, status: { in: ['ready_to_ship', 'shipped'] } },
    orderBy: { orderedAt: 'desc' },
    take: 40,
    select: { darazOrderId: true },
  })
  for (const r of rows) {
    if (out.saved >= limit) break
    try {
      if ((await saveDarazLabel(r.darazOrderId)) === 'saved') out.saved += 1
    } catch (e: any) {
      out.errors.push(`label ${r.darazOrderId}: ${e.message}`)
      // no permission yet: no point trying the others
      if (/permission|access|forbidden|insufficient|IllegalAccess/i.test(`${e.code} ${e.message}`)) break
    }
  }
  return out
}
