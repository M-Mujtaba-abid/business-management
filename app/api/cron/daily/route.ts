import { NextRequest, NextResponse } from 'next/server'
import { cronAuthorized } from '@/lib/cronAuth'
import { syncLeopardsOrders } from '@/lib/leopardsSync'
import { syncDarazOrders } from '@/lib/darazSync'
import { syncDarazMoney } from '@/lib/darazFinance'
import { syncDarazReturns } from '@/lib/darazReturns'
import { saveMissingLabels } from '@/lib/darazLabel'
import { pushStockToDaraz } from '@/lib/darazStock'
import { sendDailyReport } from '@/lib/dailyReport'
import { syncWebsiteOrders } from '@/lib/websiteOrders'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

// Vercel cron, twice a day (vercel.json):
//   ?slot=morning  09:00 Pakistan → check Leopards + Daraz, then send the morning to-do report
//   ?slot=night    22:00 Pakistan → check Leopards + Daraz, then send the night summary
export async function GET(req: NextRequest) {
  if (!cronAuthorized(req)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const slot = req.nextUrl.searchParams.get('slot') === 'morning' ? 'morning' : 'night'
  const out: Record<string, unknown> = { slot }
  const started = Date.now()
  const timeLeft = () => Date.now() - started < 35_000 // keep room for the report
  try {
    out.leopards = await syncLeopardsOrders() // fresh courier status + money before the report
  } catch (err: any) {
    console.error('Cron Leopards check failed:', err)
    out.leopardsError = err?.message || 'failed'
  }
  try {
    out.daraz = await syncDarazOrders() // new Daraz orders into the inbox, statuses of added ones
    out.darazMoney = await syncDarazMoney() // each order's Daraz payout (shown; Verify applies it)
    if (timeLeft()) out.darazStock = await pushStockToDaraz() // our stock → linked Daraz SKUs
    if (timeLeft()) out.darazReturns = await syncDarazReturns(4) // why orders came back
    if (timeLeft()) out.darazLabels = await saveMissingLabels(5) // shipping labels into order photos
  } catch (err: any) {
    console.error('Cron Daraz sync failed:', err)
    out.darazError = err?.message || 'failed'
  }
  try {
    if (timeLeft()) out.website = await syncWebsiteOrders() // missed fancystore.store orders into the Website Inbox
  } catch (err: any) {
    console.error('Cron website sync failed:', err)
    out.websiteError = err?.message || 'failed'
  }
  try {
    out.report = await sendDailyReport(slot)
  } catch (err: any) {
    console.error('Cron report failed:', err)
    out.reportError = err?.message || 'failed'
  }
  return NextResponse.json(out)
}
