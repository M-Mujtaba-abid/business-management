import { NextRequest, NextResponse } from 'next/server'
import { syncDarazOrders } from '@/lib/darazSync'
import { syncDarazMoney } from '@/lib/darazFinance'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

// "Sync Daraz" button in the Daraz Inbox: orders, then each order's money (Finance API).
// ?days=N pulls the last N days again (max 90).
export async function POST(request: NextRequest) {
  const daysParam = parseInt(request.nextUrl.searchParams.get('days') || '', 10)
  const days = Number.isFinite(daysParam) && daysParam > 0 ? Math.min(daysParam, 90) : undefined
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
    return NextResponse.json({ ...result, money })
  } catch (error: any) {
    return NextResponse.json({ error: error.message || 'Daraz sync failed', code: error.code || null }, { status: 502 })
  }
}
