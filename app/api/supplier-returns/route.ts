import { NextRequest, NextResponse } from 'next/server'
import prisma from '@/lib/prisma'

export const dynamic = 'force-dynamic'

// GET ?status=PENDING|SENT|CANCELLED → stock given back to suppliers, newest first (pending ones always first)
export async function GET(request: NextRequest) {
  try {
    const status = request.nextUrl.searchParams.get('status')
    const valid = status === 'PENDING' || status === 'SENT' || status === 'CANCELLED'
    const rows = await prisma.supplierReturn.findMany({
      where: valid ? { status } : {},
      orderBy: [{ createdAt: 'desc' }],
      take: 200,
      include: {
        item: { select: { id: true, name: true } },
        supplier: { select: { id: true, name: true } },
        person: { select: { id: true, name: true } },
      },
    })
    const rank = (s: string) => (s === 'PENDING' ? 0 : 1)
    rows.sort((a, b) => rank(a.status) - rank(b.status))
    return NextResponse.json(rows)
  } catch (error: any) {
    return NextResponse.json({ error: error.message || 'Could not load returns' }, { status: 500 })
  }
}
