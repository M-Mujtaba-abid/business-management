import { NextResponse } from 'next/server'
import { syncWebsiteOrders, websiteSyncEnabled } from '@/lib/websiteOrders'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

// "Sync" button in the Website Inbox: pull recent orders from the store (if a webhook was missed)
export async function POST() {
  if (!websiteSyncEnabled()) return NextResponse.json({ error: 'Set WEBSITE_STORE_API and WEBSITE_STORE_SECRET first' }, { status: 400 })
  return NextResponse.json(await syncWebsiteOrders())
}
