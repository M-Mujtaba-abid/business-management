import { NextRequest, NextResponse } from 'next/server'
import { verifyDarazMoney } from '@/lib/darazFinance'
import { requestActor } from '@/lib/orderLog'

export const dynamic = 'force-dynamic'

// Verify button (one order, or the selected orders): Daraz payout → received amount + profit,
// and marked received when Daraz has paid it. Body: { saleIds: string[] }
export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => ({}))
  const saleIds: string[] = Array.isArray(body.saleIds) ? body.saleIds.filter((x: unknown) => typeof x === 'string') : []
  if (!saleIds.length) return NextResponse.json({ error: 'Pick at least one order.' }, { status: 400 })
  try {
    const result = await verifyDarazMoney(saleIds, await requestActor(request))
    return NextResponse.json(result)
  } catch (error: any) {
    return NextResponse.json({ error: error.message || 'Verify failed' }, { status: 500 })
  }
}
