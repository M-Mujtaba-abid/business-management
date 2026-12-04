import { NextRequest, NextResponse } from 'next/server'
import { pushStockToDaraz } from '@/lib/darazStock'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

// "Send stock to Daraz": our in-stock count → the linked Daraz SKUs. Body: { itemIds?: string[] } (none = all linked)
export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => ({}))
  const itemIds: string[] | undefined = Array.isArray(body.itemIds) ? body.itemIds : undefined
  try {
    return NextResponse.json(await pushStockToDaraz(itemIds))
  } catch (error: any) {
    return NextResponse.json({ error: error.message || 'Could not send stock to Daraz', code: error.code || null }, { status: 502 })
  }
}
