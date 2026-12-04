'use client'

import React, { useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { ShoppingBag, X, Send, Search } from 'lucide-react'
import { toast } from 'sonner'

interface DarazSku {
  sellerSku: string
  name: string
  variation: string | null
  quantity: number | null
  price: number | null
  status: string | null
  image: string | null
}

interface StockItem {
  id: string
  name: string
  stockQty: number
  darazSku: string | null
  darazQty: number | null
  darazSyncedAt: string | null
}

// Inventory page: "Daraz stock" button → link items to Daraz SKUs and send our stock to Daraz
export default function DarazStockButton({ onChanged }: { onChanged?: () => void }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button
        onClick={() => setOpen(true)}
        title="Link items to Daraz listings and send stock to Daraz"
        className="shrink-0 flex items-center gap-1.5 px-3 py-2 rounded-xl border border-orange-200 bg-orange-50 text-orange-700 hover:bg-orange-100 text-xs font-bold"
      >
        <ShoppingBag className="h-4 w-4" /> Daraz stock
      </button>
      {open && (
        <DarazStockModal
          onClose={() => {
            setOpen(false)
            onChanged?.()
          }}
        />
      )}
    </>
  )
}

function DarazStockModal({ onClose }: { onClose: () => void }) {
  const [products, setProducts] = useState<DarazSku[]>([])
  const [items, setItems] = useState<StockItem[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [q, setQ] = useState('')

  const load = async () => {
    setLoading(true)
    try {
      const r = await fetch('/api/daraz/products', { cache: 'no-store' })
      const d = await r.json()
      if (!r.ok) throw new Error(d.error || 'Could not load Daraz products')
      setProducts(d.products)
      setItems(d.items)
      setError(null)
    } catch (e: any) {
      setError(e.message)
    } finally {
      setLoading(false)
    }
  }
  useEffect(() => {
    load()
  }, [])

  const bySku = useMemo(() => new Map(products.map((p) => [p.sellerSku, p])), [products])
  const shown = items.filter((i) => !q || i.name.toLowerCase().includes(q.toLowerCase()) || (i.darazSku || '').toLowerCase().includes(q.toLowerCase()))
  const linked = items.filter((i) => i.darazSku)

  const link = async (item: StockItem, sku: string) => {
    setBusy(item.id)
    try {
      const r = await fetch(`/api/inventory/${item.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ darazSku: sku }),
      })
      const d = await r.json()
      if (!r.ok) throw new Error(d.error || 'Could not save')
      setItems((list) => list.map((i) => (i.id === item.id ? { ...i, darazSku: sku || null, darazQty: sku ? i.darazQty : null } : i)))
      toast.success(sku ? `${item.name} linked to ${sku}` : `${item.name} unlinked`)
    } catch (e: any) {
      toast.error(e.message)
    } finally {
      setBusy(null)
    }
  }

  const send = async (ids?: string[]) => {
    setBusy(ids?.[0] || 'all')
    try {
      const r = await fetch('/api/daraz/stock', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ itemIds: ids }),
      })
      const d = await r.json()
      if (!r.ok) throw new Error(d.error || 'Could not send stock')
      const failed = (d.items || []).filter((i: any) => !i.ok)
      if (d.sent) toast.success(`Stock sent to Daraz for ${d.sent} item${d.sent > 1 ? 's' : ''}`)
      for (const f of failed.slice(0, 3)) toast.error(`${f.name}: ${f.error}`)
      if (!d.sent && !failed.length) toast.error('No linked items to send')
      await load()
    } catch (e: any) {
      toast.error(e.message)
    } finally {
      setBusy(null)
    }
  }

  return createPortal(
    <div className="fixed inset-0 z-[60] flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-slate-900/40 backdrop-blur-sm" onClick={onClose} />
      <div className="relative flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl">
        <div className="flex items-center gap-3 border-b border-slate-100 px-4 py-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-orange-200 bg-orange-50 text-orange-600">
            <ShoppingBag className="h-4 w-4" />
          </div>
          <div className="min-w-0 flex-1">
            <h3 className="text-sm font-bold text-slate-900">Daraz stock</h3>
            <p className="text-[11px] text-slate-500">
              Link each item to its Daraz listing. “Send stock” sets the Daraz quantity to what you have here (also sent automatically twice a day).
            </p>
          </div>
          <button
            onClick={() => send()}
            disabled={!!busy || !linked.length}
            className="flex items-center gap-1.5 rounded-xl bg-orange-500 px-3 py-2 text-xs font-bold text-white hover:bg-orange-600 disabled:opacity-50"
          >
            <Send className="h-4 w-4" /> {busy === 'all' ? 'Sending…' : `Send stock (${linked.length})`}
          </button>
          <button onClick={onClose} className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100" aria-label="Close">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="border-b border-slate-100 px-4 py-2">
          <div className="relative">
            <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search item or SKU…"
              className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2 pl-9 pr-3 text-xs focus:border-orange-400 focus:outline-none"
            />
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-4">
          {error && <div className="mb-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">{error}</div>}
          {loading && <div className="text-xs text-slate-400">Loading Daraz listings…</div>}
          {!loading && !items.length && <div className="text-xs text-slate-400">No inventory items yet.</div>}
          <div className="divide-y divide-slate-100 rounded-xl border border-slate-200">
            {shown.map((it) => {
              const p = it.darazSku ? bySku.get(it.darazSku) : null
              const darazNow = p?.quantity ?? it.darazQty
              const differs = it.darazSku && darazNow != null && darazNow !== it.stockQty
              return (
                <div key={it.id} className="flex flex-wrap items-center gap-2 px-3 py-2 text-xs">
                  <div className="min-w-[140px] flex-1">
                    <div className="font-semibold text-slate-800">{it.name}</div>
                    <div className="text-[11px] text-slate-500">
                      Here: <b className="font-mono text-slate-700">{it.stockQty}</b>
                      {it.darazSku && (
                        <>
                          {' · '}Daraz: <b className={`font-mono ${differs ? 'text-orange-600' : 'text-emerald-700'}`}>{darazNow ?? '—'}</b>
                        </>
                      )}
                    </div>
                  </div>
                  <select
                    value={it.darazSku || ''}
                    onChange={(e) => link(it, e.target.value)}
                    disabled={busy === it.id || loading}
                    className="w-full max-w-[280px] rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-[11px] text-slate-700 sm:w-[280px]"
                  >
                    <option value="">— Not on Daraz —</option>
                    {it.darazSku && !bySku.has(it.darazSku) && <option value={it.darazSku}>{it.darazSku} (not found on Daraz)</option>}
                    {products.map((pr) => (
                      <option key={pr.sellerSku} value={pr.sellerSku}>
                        {pr.name.slice(0, 40)}
                        {pr.variation ? ` · ${pr.variation}` : ''} — {pr.sellerSku} (qty {pr.quantity ?? '?'})
                      </option>
                    ))}
                  </select>
                  {it.darazSku && (
                    <button
                      onClick={() => send([it.id])}
                      disabled={!!busy}
                      className="rounded-lg border border-orange-200 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-orange-700 hover:bg-orange-50 disabled:opacity-50"
                    >
                      {busy === it.id ? 'Sending…' : 'Send'}
                    </button>
                  )}
                </div>
              )
            })}
          </div>
        </div>
      </div>
    </div>,
    document.body
  )
}
