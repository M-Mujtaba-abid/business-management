import { NextRequest, NextResponse } from 'next/server'
import prisma from '@/lib/prisma'
import { saveDarazLabel } from '@/lib/darazLabel'

export const dynamic = 'force-dynamic'
export const maxDuration = 30

const WORDS: Record<string, string> = {
  saved: 'Label saved to the order photos',
  already: 'The label is already saved',
  'not-added': 'Add this order to your list first',
  full: 'The order already has 5 photos',
  'no-items': 'Daraz sent no items for this order',
}

// Daraz Inbox → "Save label": the Daraz shipping label (AWB) into our order's photos
export async function POST(_request: NextRequest, { params }: { params: { id: string } }) {
  const row = await prisma.darazOrder.findUnique({ where: { id: params.id }, select: { darazOrderId: true } })
  if (!row) return NextResponse.json({ error: 'Daraz order not found' }, { status: 404 })
  try {
    const result = await saveDarazLabel(row.darazOrderId)
    const ok = result === 'saved' || result === 'already'
    return NextResponse.json({ result, message: WORDS[result] }, { status: ok ? 200 : 400 })
  } catch (error: any) {
    return NextResponse.json({ error: error.message || 'Could not get the label', code: error.code || null }, { status: 502 })
  }
}
