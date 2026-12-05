import { NextRequest, NextResponse } from 'next/server'
import prisma from '@/lib/prisma'
import { websiteEnabled, websiteSyncEnabled, lastWebsiteSync, websiteRef, webSku, WebsiteLine } from '@/lib/websiteOrders'

export const dynamic = 'force-dynamic'

const CLOSED = ['cancelled', 'returned']

// Website Inbox list. view = new (default: not added, not ignored, not cancelled) | added | ignored | all
export async function GET(request: NextRequest) {
  const view = request.nextUrl.searchParams.get('view') || 'new'
  const since = new Date(Date.now() - 90 * 86400_000)
  const rows = await prisma.websiteOrder.findMany({
    where: { orderedAt: { gte: since } },
    orderBy: { orderedAt: 'desc' },
    take: 500,
    select: {
      id: true,
      storeOrderId: true,
      status: true,
      orderedAt: true,
      customerName: true,
      phone: true,
      email: true,
      address: true,
      city: true,
      items: true,
      subtotal: true,
      discount: true,
      shippingFee: true,
      total: true,
      paymentMethod: true,
      couponCode: true,
      ignored: true,
    },
  })

  // Already in our order list? (externalOrderId "FS-<id>")
  const refs = rows.map((r) => websiteRef(r.storeOrderId))
  const sales = refs.length
    ? await prisma.sale.findMany({ where: { externalOrderId: { in: refs } }, select: { externalOrderId: true, orderNo: true } })
    : []
  const addedAs = new Map<string, number | null>()
  for (const s of sales) if (s.externalOrderId && !addedAs.has(s.externalOrderId)) addedAs.set(s.externalOrderId, s.orderNo)

  // What each store product was saved as before (pre-fills cost / category / supplier)
  const keys = Array.from(new Set(rows.flatMap((r) => ((r.items as unknown as WebsiteLine[]) || []).map(webSku))))
  const links = keys.length ? await prisma.darazSkuLink.findMany({ where: { sku: { in: keys } } }) : []

  const list = rows.map((r) => {
    const ref = websiteRef(r.storeOrderId)
    return { ...r, ref, added: addedAs.has(ref), addedOrderNo: addedAs.get(ref) ?? null }
  })
  const isNew = (o: (typeof list)[number]) => !o.added && !o.ignored && !CLOSED.includes(o.status)
  const counts = {
    new: list.filter(isNew).length,
    added: list.filter((o) => o.added).length,
    ignored: list.filter((o) => !o.added && o.ignored).length,
    all: list.length,
  }
  const shown =
    view === 'added' ? list.filter((o) => o.added) : view === 'ignored' ? list.filter((o) => !o.added && o.ignored) : view === 'all' ? list : list.filter(isNew)

  // Our Website order source; COD is collected by Leopards
  const [orderSource, leopards] = await Promise.all([
    prisma.orderSource.findFirst({ where: { name: { equals: 'website', mode: 'insensitive' } }, select: { id: true } }),
    prisma.paymentSource.findFirst({ where: { name: { equals: 'leopards', mode: 'insensitive' } }, select: { id: true } }),
  ])

  return NextResponse.json({
    configured: websiteEnabled(),
    canSync: websiteSyncEnabled(),
    lastSync: await lastWebsiteSync(),
    counts,
    orders: shown,
    links: Object.fromEntries(links.map((l) => [l.sku, l])),
    sourceIds: { orderSourceId: orderSource?.id || null, codPaymentSourceId: leopards?.id || null },
  })
}
