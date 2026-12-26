import { NextRequest, NextResponse } from 'next/server'
import prisma from '@/lib/prisma'
import { InventoryError, inventoryErrorResponse, logInventory } from '@/lib/inventory'
import { nameMaps, requestActor } from '@/lib/orderLog'

export const dynamic = 'force-dynamic'

const r2 = (n: number) => Math.round(n * 100) / 100
const rs = (n: number) => `Rs. ${Math.round(n).toLocaleString('en-PK')}`

// GET → who this item was bought from, and who paid, to fill the "Return to supplier" form.
// { avgCost, stockQty, suppliers: [{ supplierId, supplier, lastUnitCost, payers: [{ personId, person, paid }], defaultPersonId }] }
// suppliers: newest purchase first.
export async function GET(_request: NextRequest, { params }: { params: { id: string } }) {
  try {
    const item = await prisma.inventoryItem.findUnique({ where: { id: params.id }, select: { id: true, avgCost: true, stockQty: true } })
    if (!item) return NextResponse.json({ error: 'Item not found' }, { status: 404 })
    const purchases = await prisma.stockPurchase.findMany({
      where: { itemId: item.id, supplierId: { not: null } },
      orderBy: { createdAt: 'desc' },
      select: {
        supplierId: true,
        unitCost: true,
        supplier: { select: { name: true } },
        payments: { select: { personId: true, amount: true, person: { select: { name: true } } } },
      },
    })
    const bySupplier = new Map<
      string,
      { supplierId: string; supplier: string; lastUnitCost: number; payers: Map<string, { personId: string; person: string; paid: number }>; defaultPersonId: string | null }
    >()
    for (const p of purchases) {
      if (!p.supplierId) continue
      let s = bySupplier.get(p.supplierId)
      if (!s) {
        // newest purchase from this supplier: whoever paid the most of it is the default
        const top = [...p.payments].sort((a, b) => b.amount - a.amount)[0]
        s = { supplierId: p.supplierId, supplier: p.supplier?.name || '?', lastUnitCost: p.unitCost, payers: new Map(), defaultPersonId: top?.personId ?? null }
        bySupplier.set(p.supplierId, s)
      }
      for (const pay of p.payments) {
        const x = s.payers.get(pay.personId) || { personId: pay.personId, person: pay.person.name, paid: 0 }
        x.paid = r2(x.paid + pay.amount)
        s.payers.set(pay.personId, x)
      }
    }
    return NextResponse.json({
      avgCost: item.avgCost,
      stockQty: item.stockQty,
      suppliers: Array.from(bySupplier.values()).map((s) => ({ ...s, payers: Array.from(s.payers.values()) })),
    })
  } catch (error: any) {
    return NextResponse.json({ error: error.message || 'Could not load' }, { status: 500 })
  }
}

// Mark stock to give back to the supplier. It leaves stock now (status PENDING);
// its value goes to the supplier's advance only when "Sent" is pressed.
// POST { quantity, supplierId, personId, unitCost?, reason }
export async function POST(request: NextRequest, { params }: { params: { id: string } }) {
  try {
    const body = await request.json().catch(() => ({}))
    const qty = parseInt(String(body.quantity), 10)
    const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 300) : ''
    const supplierId = String(body.supplierId || '')
    const personId = String(body.personId || '')
    if (!Number.isInteger(qty) || qty <= 0) return NextResponse.json({ error: 'Enter how many to return (1 or more).' }, { status: 400 })
    if (!reason) return NextResponse.json({ error: 'Write the reason for the return.' }, { status: 400 })
    const names = await nameMaps()
    if (!names.suppliers.has(supplierId)) return NextResponse.json({ error: 'Pick the supplier it goes back to.' }, { status: 400 })
    if (!names.people.has(personId)) return NextResponse.json({ error: 'Pick whose advance it goes to.' }, { status: 400 })
    const actor = await requestActor(request)

    const ret = await prisma.$transaction(async (tx) => {
      const before = await tx.inventoryItem.findUnique({ where: { id: params.id } })
      if (!before) throw new InventoryError('Item not found.')
      const given = body.unitCost === undefined || body.unitCost === null || body.unitCost === '' ? NaN : parseFloat(String(body.unitCost))
      const unit = r2(isNaN(given) ? before.avgCost : given)
      if (!(unit >= 0)) throw new InventoryError('Enter a valid price per piece.')
      // never below zero (atomic)
      const res = await tx.inventoryItem.updateMany({ where: { id: before.id, stockQty: { gte: qty } }, data: { stockQty: { decrement: qty } } })
      const it = await tx.inventoryItem.findUnique({ where: { id: before.id } })
      if (res.count === 0 || !it) throw new InventoryError(`Only ${it?.stockQty ?? before.stockQty} in stock, cannot return ${qty}.`)
      const amount = r2(qty * unit)
      const created = await tx.supplierReturn.create({
        data: { itemId: it.id, supplierId, personId, quantity: qty, unitCost: unit, amount, reason, createdBy: actor.name ?? null },
      })
      await logInventory(tx, {
        itemId: it.id,
        action: 'return_marked',
        qtyChange: -qty,
        qtyAfter: it.stockQty,
        unitCost: unit,
        amount,
        message:
          `${qty} to return to ${names.suppliers.get(supplierId)} (${reason}) · ${rs(amount)} goes to ${names.people.get(personId)}'s advance when sent` +
          ` · ${it.stockQty} in stock`,
        actor,
        details: { returnId: created.id, reason, supplierId, personId },
      })
      return created
    })
    return NextResponse.json(ret, { status: 201 })
  } catch (error: any) {
    const handled = inventoryErrorResponse(error)
    if (handled) return NextResponse.json(handled, { status: 400 })
    return NextResponse.json({ error: error.message || 'Could not save the return' }, { status: 500 })
  }
}
