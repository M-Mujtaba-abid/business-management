import { NextRequest, NextResponse } from 'next/server'
import prisma from '@/lib/prisma'

export const dynamic = 'force-dynamic'

// After an order is added from the Daraz Inbox: remember what each Daraz SKU is in our app,
// so the next order of the same SKU comes pre-filled
export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => ({}))
  const links: any[] = Array.isArray(body.links) ? body.links : []
  let saved = 0
  for (const l of links) {
    const sku = String(l.sku || '').trim()
    const productName = String(l.productName || '').trim()
    const costPrice = parseFloat(l.costPrice)
    if (!sku || !productName || !Number.isFinite(costPrice)) continue
    const data = { productName, categoryId: l.categoryId || null, supplierId: l.supplierId || null, costPrice }
    await prisma.darazSkuLink.upsert({ where: { sku }, update: data, create: { sku, ...data } })
    saved += 1
  }
  return NextResponse.json({ saved })
}
