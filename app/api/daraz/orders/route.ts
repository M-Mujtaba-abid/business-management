import { NextRequest, NextResponse } from 'next/server'
import prisma from '@/lib/prisma'
import { darazEnabled, loadToken } from '@/lib/daraz'
import { lastDarazSync, darazStatusWord, DarazLine } from '@/lib/darazSync'

export const dynamic = 'force-dynamic'

const CLOSED = ['canceled', 'cancelled', 'unpaid']

// Daraz Inbox list. view = new (default: not added, not ignored, not cancelled) | added | ignored | all
export async function GET(request: NextRequest) {
  const view = request.nextUrl.searchParams.get('view') || 'new'
  const since = new Date(Date.now() - 90 * 86400_000)

  const rows = await prisma.darazOrder.findMany({
    where: { orderedAt: { gte: since } },
    orderBy: { orderedAt: 'desc' },
    take: 500,
    select: {
      id: true,
      darazOrderId: true,
      status: true,
      orderedAt: true,
      darazUpdatedAt: true,
      customerName: true,
      phone: true,
      address: true,
      city: true,
      items: true,
      total: true,
      shippingFee: true,
      paymentMethod: true,
      ignored: true,
    },
  })

  // Which of them are already in our order list (by Daraz order ID)
  const ids = rows.map((r) => r.darazOrderId)
  const sales = ids.length
    ? await prisma.sale.findMany({ where: { externalOrderId: { in: ids } }, select: { externalOrderId: true, orderNo: true } })
    : []
  const addedAs = new Map<string, number | null>()
  for (const s of sales) if (s.externalOrderId && !addedAs.has(s.externalOrderId)) addedAs.set(s.externalOrderId, s.orderNo)

  // What each Daraz SKU was saved as before (pre-fills the order form)
  const skus = Array.from(new Set(rows.flatMap((r) => ((r.items as unknown as DarazLine[]) || []).map((l) => l.sku)).filter(Boolean)))
  const links = skus.length ? await prisma.darazSkuLink.findMany({ where: { sku: { in: skus } } }) : []
  const linkBySku = Object.fromEntries(links.map((l) => [l.sku, l]))

  const list = rows.map((r) => ({
    ...r,
    statusWord: darazStatusWord(r.status),
    added: addedAs.has(r.darazOrderId),
    addedOrderNo: addedAs.get(r.darazOrderId) ?? null,
  }))
  const isNew = (o: (typeof list)[number]) => !o.added && !o.ignored && !CLOSED.includes(o.status)
  const counts = {
    new: list.filter(isNew).length,
    added: list.filter((o) => o.added).length,
    ignored: list.filter((o) => !o.added && o.ignored).length,
    all: list.length,
  }
  const shown =
    view === 'added'
      ? list.filter((o) => o.added)
      : view === 'ignored'
        ? list.filter((o) => !o.added && o.ignored)
        : view === 'all'
          ? list
          : list.filter(isNew)

  // Our Daraz order / payment source, so "Add" can pre-select them
  const [orderSource, paymentSource] = await Promise.all([
    prisma.orderSource.findFirst({ where: { name: { equals: 'daraz', mode: 'insensitive' } }, select: { id: true } }),
    prisma.paymentSource.findFirst({ where: { name: { equals: 'daraz', mode: 'insensitive' } }, select: { id: true } }),
  ])

  return NextResponse.json({
    configured: darazEnabled(),
    connected: !!(await loadToken()),
    lastSync: await lastDarazSync(),
    counts,
    orders: shown,
    links: linkBySku,
    sourceIds: { orderSourceId: orderSource?.id || null, paymentSourceId: paymentSource?.id || null },
  })
}
