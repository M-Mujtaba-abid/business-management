import { NextRequest, NextResponse } from 'next/server'
import { syncDarazOrders } from '@/lib/darazSync'
import { syncDarazMoney } from '@/lib/darazFinance'
import { syncDarazReturns } from '@/lib/darazReturns'
import { saveMissingLabels } from '@/lib/darazLabel'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

// "Sync Daraz" button in the Daraz Inbox: orders, then each order's money (Finance API), return reasons and
// shipping labels of added orders. Each extra step is skipped when time runs short (60 s limit).
// ?days=N pulls the last N days again (max 90).
export async function POST(request: NextRequest) {
  const daysParam = parseInt(request.nextUrl.searchParams.get('days') || '', 10)
  const days = Number.isFinite(daysParam) && daysParam > 0 ? Math.min(daysParam, 90) : undefined
  const started = Date.now()
  const timeLeft = () => 60_000 - (Date.now() - started) > 15_000
  try {
    const result = await syncDarazOrders({ days })
    if (!result.configured) return NextResponse.json({ error: 'DARAZ_APP_KEY / DARAZ_APP_SECRET are not set on the server.' }, { status: 503 })
    if (!result.connected) return NextResponse.json({ error: 'Daraz is not connected. Open Settings → Daraz → Connect.' }, { status: 409 })
    let money: Awaited<ReturnType<typeof syncDarazMoney>> | null = null
    try {
      money = await syncDarazMoney({ days: days || 60 })
    } catch (e: any) {
      result.errors.push(`money: ${e.message}`)
    }
    let returns: Awaited<ReturnType<typeof syncDarazReturns>> | null = null
    if (timeLeft()) {
      returns = await syncDarazReturns(4)
      result.errors.push(...returns.errors)
    }
    let labels: Awaited<ReturnType<typeof saveMissingLabels>> | null = null
    if (timeLeft()) {
      labels = await saveMissingLabels(5)
      result.errors.push(...labels.errors.slice(0, 1))
    }
    return NextResponse.json({ ...result, money, returns, labels })
  } catch (error: any) {
    return NextResponse.json({ error: error.message || 'Daraz sync failed', code: error.code || null }, { status: 502 })
  }
}
