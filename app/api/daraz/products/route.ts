import { NextResponse } from 'next/server'
import prisma from '@/lib/prisma'
import { listDarazProducts } from '@/lib/darazStock'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

// Inventory → Daraz stock: our Daraz listings (to link) and the inventory items with their link
export async function GET() {
  try {
    const [products, items] = await Promise.all([
      listDarazProducts(),
      prisma.inventoryItem.findMany({
        where: { active: true },
        orderBy: { name: 'asc' },
        select: { id: true, name: true, stockQty: true, darazSku: true, darazQty: true, darazSyncedAt: true },
      }),
    ])
    return NextResponse.json({ products, items })
  } catch (error: any) {
    return NextResponse.json({ error: error.message || 'Could not load Daraz products', code: error.code || null }, { status: 502 })
  }
}
