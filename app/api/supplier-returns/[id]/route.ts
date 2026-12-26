import { NextRequest, NextResponse } from 'next/server'
import prisma from '@/lib/prisma'
import { InventoryError, inventoryErrorResponse, logInventory } from '@/lib/inventory'
import { requestActor } from '@/lib/orderLog'

export const dynamic = 'force-dynamic'

const rs = (n: number) => `Rs. ${Math.round(n).toLocaleString('en-PK')}`

// PATCH { action: 'sent' }   → the stock was really sent back: its value is added to the supplier's advance
//                              (for the person chosen); In hand does not change
// PATCH { action: 'cancel' } → not returning after all: the stock comes back
// Only a PENDING return can be changed.
export async function PATCH(request: NextRequest, { params }: { params: { id: string } }) {
  try {
    const body = await request.json().catch(() => ({}))
    const action = body.action
    if (action !== 'sent' && action !== 'cancel') return NextResponse.json({ error: 'Unknown action' }, { status: 400 })
    const actor = await requestActor(request)

    const result = await prisma.$transaction(async (tx) => {
      const r = await tx.supplierReturn.findUnique({
        where: { id: params.id },
        include: { supplier: { select: { name: true } }, person: { select: { name: true } } },
      })
      if (!r) throw new InventoryError('Return not found.')
      // only once (atomic): PENDING → SENT / CANCELLED
      const moved = await tx.supplierReturn.updateMany({
        where: { id: r.id, status: 'PENDING' },
        data: action === 'sent' ? { status: 'SENT', sentAt: new Date(), sentBy: actor.name ?? null } : { status: 'CANCELLED' },
      })
      if (moved.count === 0) throw new InventoryError(`This return is already ${r.status === 'SENT' ? 'sent' : 'cancelled'}.`)

      if (action === 'sent') {
        const it = await tx.inventoryItem.findUnique({ where: { id: r.itemId }, select: { stockQty: true } })
        await logInventory(tx, {
          itemId: r.itemId,
          action: 'return_sent',
          qtyChange: 0,
          qtyAfter: it?.stockQty ?? 0,
          unitCost: r.unitCost,
          amount: r.amount,
          message: `${r.quantity} sent back to ${r.supplier.name} (${r.reason}) · ${rs(r.amount)} added to ${r.person.name}'s advance with ${r.supplier.name}`,
          actor,
          details: { returnId: r.id },
        })
      } else {
        const it = await tx.inventoryItem.update({ where: { id: r.itemId }, data: { stockQty: { increment: r.quantity } }, select: { stockQty: true } })
        await logInventory(tx, {
          itemId: r.itemId,
          action: 'return_cancelled',
          qtyChange: r.quantity,
          qtyAfter: it.stockQty,
          unitCost: r.unitCost,
          message: `Return to ${r.supplier.name} cancelled · ${r.quantity} back in stock · ${it.stockQty} in stock`,
          actor,
          details: { returnId: r.id },
        })
      }
      return tx.supplierReturn.findUnique({ where: { id: r.id } })
    })
    return NextResponse.json(result)
  } catch (error: any) {
    const handled = inventoryErrorResponse(error)
    if (handled) return NextResponse.json(handled, { status: 400 })
    return NextResponse.json({ error: error.message || 'Could not update the return' }, { status: 500 })
  }
}
