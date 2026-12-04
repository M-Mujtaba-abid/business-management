'use client'

import React, { useState } from 'react'
import { createPortal } from 'react-dom'
import { ShoppingBag, X, CheckCircle2, BadgeCheck } from 'lucide-react'
import { toast } from 'sonner'

export interface DarazMoneyLine {
  name: string
  amount: number
  date: string | null
  paid: boolean
  statement: string | null
  sku: string | null
}

export interface DarazMoney {
  lines: DarazMoneyLine[]
  itemPrice: number
  fees: number
  payout: number
  paid: boolean
  statement: string | null
}

interface Props {
  money: DarazMoney
  checkedAt?: string | null
  saleIds: string[]
  orderNo?: number | null
  orderStatus: string
  received: number // our received / expected amount for the whole order (returned: minus the return loss)
  paymentReceived: boolean
  onChanged?: () => void
}

const rs = (n: number) => `Rs. ${(Math.round(n * 100) / 100).toLocaleString()}`

export async function verifyDaraz(saleIds: string[]): Promise<boolean> {
  try {
    const r = await fetch('/api/daraz/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ saleIds }),
    })
    const d = await r.json()
    if (!r.ok) throw new Error(d.error || 'Verify failed')
    if (d.verified) toast.success(`Verified ${d.verified} order${d.verified > 1 ? 's' : ''}${d.received ? `, ${d.received} marked received` : ''}`)
    for (const s of d.skipped || []) toast.error(`${s.order}: ${s.reason}`)
    if (!d.verified && !(d.skipped || []).length) toast.error('Nothing to verify')
    return d.verified > 0
  } catch (e: any) {
    toast.error(e.message)
    return false
  }
}

// Order list: Daraz payout chip (green = our amount already matches Daraz). Click → fee breakdown + Verify
export function DarazMoneyButton(props: Props) {
  const [open, setOpen] = useState(false)
  const { money, received } = props
  const matches = Math.abs(received - money.payout) < 1
  return (
    <>
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation()
          setOpen(true)
        }}
        title={`Daraz payout ${rs(money.payout)}${matches ? " (matches)" : " — click to check / Verify"}`}
        className={`mt-1 inline-flex max-w-full items-center gap-1 whitespace-nowrap rounded-md border px-1.5 py-0.5 text-[10px] font-bold ${
          matches ? 'border-emerald-200 bg-emerald-50 text-emerald-700' : 'border-orange-200 bg-orange-50 text-orange-700'
        }`}
      >
        {matches ? <BadgeCheck className="h-3 w-3" /> : <ShoppingBag className="h-3 w-3" />}
        Daraz Rs {Math.round(money.payout).toLocaleString()}
        {!matches && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-orange-500" />}
      </button>
      {open && <DarazMoneyDialog {...props} onClose={() => setOpen(false)} />}
    </>
  )
}

function DarazMoneyDialog({ money, checkedAt, saleIds, orderNo, orderStatus, received, paymentReceived, onChanged, onClose }: Props & { onClose: () => void }) {
  const [busy, setBusy] = useState(false)
  const diff = Math.round((money.payout - received) * 100) / 100
  const delivered = orderStatus === 'DELIVERED'
  const returned = orderStatus === 'RETURNED'

  const verify = async () => {
    setBusy(true)
    const ok = await verifyDaraz(saleIds)
    setBusy(false)
    if (ok) {
      onChanged?.()
      onClose()
    }
  }

  return createPortal(
    <div className="fixed inset-0 z-[70] flex items-center justify-center p-4" onClick={(e) => e.stopPropagation()}>
      <div className="absolute inset-0 bg-slate-900/40 backdrop-blur-sm" onClick={onClose} />
      <div className="relative w-full max-w-md overflow-hidden rounded-2xl bg-white shadow-2xl">
        <div className="flex items-center gap-3 border-b border-slate-100 px-4 py-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-orange-200 bg-orange-50 text-orange-600">
            <ShoppingBag className="h-4 w-4" />
          </div>
          <div className="min-w-0 flex-1">
            <h3 className="text-sm font-bold text-slate-900">Daraz money{orderNo ? ` · #${orderNo}` : ''}</h3>
            <p className="text-[11px] text-slate-500">
              {money.paid ? 'Paid by Daraz' : 'Not paid by Daraz yet'}
              {money.statement ? ` · ${money.statement}` : ''}
              {checkedAt ? ` · checked ${new Date(checkedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}` : ''}
            </p>
          </div>
          <button onClick={onClose} className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100" aria-label="Close">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="max-h-[50vh] overflow-y-auto px-4 py-3">
          <table className="w-full text-xs">
            <tbody>
              {money.lines.map((l, i) => (
                <tr key={i} className="border-b border-slate-100 last:border-0">
                  <td className="py-1.5 pr-2 text-slate-600">
                    {l.name}
                    {l.date && <span className="block text-[10px] text-slate-400">{l.date}</span>}
                  </td>
                  <td className={`py-1.5 text-right font-mono font-semibold ${l.amount < 0 ? 'text-rose-600' : 'text-emerald-700'}`}>
                    {l.amount > 0 ? '+' : ''}
                    {rs(l.amount)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="space-y-1 border-t border-slate-100 bg-slate-50 px-4 py-3 font-mono text-xs">
          <div className="flex justify-between text-slate-600">
            <span>Item price</span>
            <span>{rs(money.itemPrice)}</span>
          </div>
          <div className="flex justify-between text-rose-600">
            <span>Daraz fees</span>
            <span>− {rs(money.fees)}</span>
          </div>
          <div className="flex justify-between text-sm font-bold text-slate-900">
            <span>{money.payout < 0 ? 'Daraz takes from you' : 'Daraz pays you'}</span>
            <span>{rs(money.payout)}</span>
          </div>
          <div className="flex justify-between text-slate-500">
            <span>{returned ? 'In the app now (− return loss)' : 'In the app now'}</span>
            <span>{rs(received)}</span>
          </div>
          <div className={`flex justify-between font-bold ${Math.abs(diff) < 1 ? 'text-emerald-700' : 'text-orange-700'}`}>
            <span>Difference</span>
            <span>
              {diff > 0 ? '+' : ''}
              {rs(diff)}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-2 border-t border-slate-100 px-4 py-3">
          {Math.abs(diff) < 1 && (paymentReceived || !money.paid) ? (
            <span className="flex items-center gap-1 text-xs font-bold text-emerald-700">
              <CheckCircle2 className="h-4 w-4" /> Matches Daraz
            </span>
          ) : (
            <span className="text-[11px] text-slate-500">
              {returned
                ? money.payout > 0
                  ? 'Daraz has not settled this return yet. Verify works once it shows the return cost.'
                  : `Verify puts ${rs(-money.payout)} as the return loss (profit −${rs(-money.payout)}).`
                : delivered
                  ? `Verify puts ${rs(money.payout)} as the received amount and works out the profit again${money.paid && !paymentReceived ? ', and marks it received' : ''}.`
                  : 'Verify works once the order is Delivered or Returned.'}
            </span>
          )}
          <button
            onClick={verify}
            disabled={busy || !(delivered || (returned && money.payout <= 0))}
            className="ml-auto shrink-0 rounded-xl bg-emerald-500 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-600 disabled:opacity-50"
          >
            {busy ? 'Verifying…' : 'Verify'}
          </button>
        </div>
      </div>
    </div>,
    document.body
  )
}
