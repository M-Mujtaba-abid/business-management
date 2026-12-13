'use client'

import React, { useEffect, useMemo, useState } from 'react'
import { ArrowUpRight, Trash2 } from 'lucide-react'
import { toast } from 'sonner'

interface Withdrawal {
  id: string
  personId: string
  amount: number
  reason: string | null
  type?: 'PROFIT' | 'CAPITAL'
  createdAt: string
  person?: { id: string; name: string } | null
}

const rs = (n: number) => `Rs. ${Math.round(n).toLocaleString()}`

// Expenses page → Withdrawals tab: every withdrawal, all people, all time (newest first).
// New withdrawals are made from Payments (each person's card), which checks the own money first.
export default function WithdrawalsList() {
  const [rows, setRows] = useState<Withdrawal[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [personFilter, setPersonFilter] = useState('ALL')
  const [typeFilter, setTypeFilter] = useState<'ALL' | 'PROFIT' | 'CAPITAL'>('ALL')
  const [deletingId, setDeletingId] = useState<string | null>(null)

  useEffect(() => {
    setIsLoading(true)
    fetch('/api/withdrawals', { cache: 'no-store' })
      .then((r) => r.json())
      .then((data) => {
        if (Array.isArray(data)) setRows(data)
      })
      .catch(() => toast.error('Could not load withdrawals'))
      .finally(() => setIsLoading(false))
  }, [])

  const people = useMemo(() => {
    const m = new Map<string, string>()
    for (const w of rows) m.set(w.personId, w.person?.name || 'Unknown')
    return Array.from(m, ([id, name]) => ({ id, name }))
  }, [rows])

  const shown = rows.filter(
    (w) => (personFilter === 'ALL' || w.personId === personFilter) && (typeFilter === 'ALL' || (w.type || 'PROFIT') === typeFilter)
  )
  const total = shown.reduce((a, w) => a + w.amount, 0)

  const remove = async (w: Withdrawal) => {
    const name = w.person?.name || 'this person'
    if (!confirm(`Delete this withdrawal?\n\n${name}: ${rs(w.amount)}${w.reason ? ` (${w.reason})` : ''}\n${name}'s In hand will go back up by ${rs(w.amount)}.`)) return
    setDeletingId(w.id)
    try {
      const res = await fetch(`/api/withdrawals/${w.id}`, { method: 'DELETE' })
      if (!res.ok) throw new Error((await res.json().catch(() => null))?.error || 'Could not delete the withdrawal')
      setRows((list) => list.filter((x) => x.id !== w.id))
      toast.success('Withdrawal deleted')
    } catch (e: any) {
      toast.error(e?.message || 'Could not delete the withdrawal')
    } finally {
      setDeletingId(null)
    }
  }

  const typeBadge = (t?: string) =>
    t === 'CAPITAL' ? (
      <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold border bg-blue-500/10 text-blue-600 border-blue-500/20">Capital back</span>
    ) : (
      <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold border bg-violet-500/10 text-violet-600 border-violet-500/20">Profit</span>
    )

  const deleteButton = (w: Withdrawal) => (
    <button
      onClick={() => remove(w)}
      disabled={deletingId === w.id}
      title="Delete withdrawal"
      aria-label="Delete withdrawal"
      className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition disabled:opacity-40"
    >
      <Trash2 className="h-4 w-4" />
    </button>
  )

  const pill = (active: boolean) =>
    `px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition ${
      active ? 'bg-violet-600 text-white font-bold shadow-md shadow-violet-600/10' : 'bg-slate-100/80 text-slate-500 hover:text-slate-800'
    }`

  return (
    <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-sm space-y-4">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
          <button onClick={() => setPersonFilter('ALL')} className={pill(personFilter === 'ALL')}>
            Everyone
          </button>
          {people.map((p) => (
            <button key={p.id} onClick={() => setPersonFilter(p.id)} className={pill(personFilter === p.id)}>
              {p.name}
            </button>
          ))}
          <span className="mx-1 h-5 w-px bg-slate-200 shrink-0" />
          {(['ALL', 'PROFIT', 'CAPITAL'] as const).map((t) => (
            <button key={t} onClick={() => setTypeFilter(t)} className={pill(typeFilter === t)}>
              {t === 'ALL' ? 'All types' : t === 'PROFIT' ? 'Profit' : 'Capital back'}
            </button>
          ))}
        </div>
        <div className="text-xs text-slate-500 shrink-0">
          {shown.length} withdrawal{shown.length === 1 ? '' : 's'} · Total <b className="font-mono text-violet-700 text-sm">{rs(total)}</b>
        </div>
      </div>

      {isLoading ? (
        <div className="space-y-3">
          {[...Array(4)].map((_, i) => (
            <div key={i} className="h-14 bg-slate-100/40 rounded-xl animate-pulse" />
          ))}
        </div>
      ) : shown.length === 0 ? (
        <div className="p-12 text-center border border-dashed border-slate-200 rounded-xl">
          <ArrowUpRight className="h-10 w-10 text-slate-400 mx-auto mb-2" />
          <p className="text-slate-500 text-sm font-medium">No withdrawals</p>
          <p className="text-slate-500 text-xs mt-1">Withdraw from a person&apos;s card on the Payments page.</p>
        </div>
      ) : (
        <>
          {/* Phones: compact list */}
          <div className="md:hidden divide-y divide-slate-100">
            {shown.map((w) => (
              <div key={w.id} className="py-3 flex items-start justify-between gap-3">
                <div className="min-w-0 space-y-1">
                  <div className="font-semibold text-sm text-slate-900">{w.person?.name || 'Unknown'}</div>
                  {w.reason && <div className="text-[11px] text-slate-500 break-words">{w.reason}</div>}
                  <div className="flex flex-wrap items-center gap-2">
                    {typeBadge(w.type)}
                    <span className="text-[11px] text-slate-500">{new Date(w.createdAt).toLocaleDateString()}</span>
                  </div>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <div className="font-mono font-bold text-violet-700 text-sm">{rs(w.amount)}</div>
                  {deleteButton(w)}
                </div>
              </div>
            ))}
          </div>

          {/* Tablet / desktop: table */}
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left text-xs text-slate-700">
              <thead className="bg-slate-50/60 text-slate-500 uppercase tracking-wider font-semibold border-b border-slate-200">
                <tr>
                  <th className="px-4 py-3">Date</th>
                  <th className="px-4 py-3">Person</th>
                  <th className="px-4 py-3">Type</th>
                  <th className="px-4 py-3">Reason</th>
                  <th className="px-4 py-3">Amount</th>
                  <th className="px-4 py-3 w-10"></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100/60">
                {shown.map((w) => (
                  <tr key={w.id} className="hover:bg-slate-100/40 transition">
                    <td className="px-4 py-3.5 text-slate-500 font-mono">{new Date(w.createdAt).toLocaleDateString()}</td>
                    <td className="px-4 py-3.5 font-semibold text-slate-900">{w.person?.name || 'Unknown'}</td>
                    <td className="px-4 py-3.5">{typeBadge(w.type)}</td>
                    <td className="px-4 py-3.5 text-slate-600">{w.reason || '—'}</td>
                    <td className="px-4 py-3.5 font-mono font-bold text-violet-700 text-sm">{rs(w.amount)}</td>
                    <td className="px-2 py-3.5 text-right">{deleteButton(w)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  )
}
