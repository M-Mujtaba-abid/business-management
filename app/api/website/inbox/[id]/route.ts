import { NextRequest, NextResponse } from 'next/server'
import prisma from '@/lib/prisma'

export const dynamic = 'force-dynamic'

// Website Inbox: hide an order (Ignore) or bring it back
export async function PATCH(request: NextRequest, { params }: { params: { id: string } }) {
  const body = await request.json().catch(() => ({}))
  if (typeof body.ignored !== 'boolean') return NextResponse.json({ error: 'ignored (true / false) is required' }, { status: 400 })
  const row = await prisma.websiteOrder.update({ where: { id: params.id }, data: { ignored: body.ignored } }).catch(() => null)
  if (!row) return NextResponse.json({ error: 'Website order not found' }, { status: 404 })
  return NextResponse.json({ ok: true, ignored: row.ignored })
}
