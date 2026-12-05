import { NextRequest, NextResponse } from 'next/server'
import { storeSecretOk, websiteEnabled, receiveWebsiteOrder } from '@/lib/websiteOrders'

export const dynamic = 'force-dynamic'

// Webhook from fancystore.store: a new order, or a status change of one.
// Public in middleware; protected by the "x-store-secret" header (WEBSITE_STORE_SECRET).
export async function POST(request: NextRequest) {
  if (!websiteEnabled()) return NextResponse.json({ error: 'Website orders are not set up' }, { status: 503 })
  if (!storeSecretOk(request.headers.get('x-store-secret'))) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const body = await request.json().catch(() => null)
  const order = body?.order
  if (!order?.id) return NextResponse.json({ error: 'order is required' }, { status: 400 })
  try {
    const r = await receiveWebsiteOrder(order)
    if (!r) return NextResponse.json({ error: 'Bad order' }, { status: 400 })
    return NextResponse.json({ ok: true, isNew: r.isNew, alerted: r.alert?.sent ?? 0 })
  } catch (e: any) {
    console.error('Website order webhook failed:', e)
    return NextResponse.json({ error: 'Could not save the order' }, { status: 500 })
  }
}
