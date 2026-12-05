'use client'

import React, { useCallback, useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { ShoppingBag, RefreshCw, X, Plus, EyeOff, Eye, MapPin, Phone, CheckCircle2, AlertTriangle, FileText, Undo2 } from 'lucide-react'
import { toast } from 'sonner'
import type { OrderPrefill } from './ui/QuickOrderForm'

interface Line {
  sku: string
  name: string
  variation: string | null
  image: string | null
  price: number
  paid: number
  quantity: number
  status: string
}

interface InboxOrder {
  id: string
  darazOrderId: string
  status: string
  statusWord: string
  orderedAt: string
  customerName: string
  phone: string | null
  address: string
  city: string
  items: Line[]
  total: number
  shippingFee: number
  paymentMethod: string | null
  ignored: boolean
  added: boolean
  addedOrderNo: number | null
  labelSavedAt: string | null
  returnReasons: { sku: string | null; name: string | null; reason: string; status: string | null }[]
}

interface SkuLink {
  sku: string
  productName: string
  categoryId: string | null
  supplierId: string | null
  costPrice: number
}

interface InboxData {
  configured: boolean
  connected: boolean
  lastSync: string | null
  counts: { new: number; added: number; ignored: number; returns: number; all: number }
  orders: InboxOrder[]
  links: Record<string, SkuLink>
  sourceIds: { orderSourceId: string | null; paymentSourceId: string | null }
  returnSummary: { reasons: { reason: string; count: number }[]; products: { sku: string; name: string; count: number }[] } | null
}

type View = 'new' | 'added' | 'ignored' | 'returns' | 'all'

const rs = (n: number) => `Rs. ${Math.round(n).toLocaleString()}`
const when = (iso: string) =>
  new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Asia/Karachi' })

const STATUS_TONE: Record<string, string> = {
  pending: 'bg-amber-50 text-amber-700 border-amber-200',
  packed: 'bg-sky-50 text-sky-700 border-sky-200',
  ready_to_ship: 'bg-sky-50 text-sky-700 border-sky-200',
  shipped: 'bg-blue-50 text-blue-700 border-blue-200',
  delivered: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  returned: 'bg-rose-50 text-rose-700 border-rose-200',
  failed: 'bg-rose-50 text-rose-700 border-rose-200',
  canceled: 'bg-slate-100 text-slate-500 border-slate-200',
}

// The order form starts filled in with the Daraz order (SKU seen before → our name, category, supplier, cost)
function toPrefill(o: InboxOrder, data: InboxData): OrderPrefill {
  return {
    customerName: o.customerName,
    customerPhone: o.phone || '',
    city: o.city,
    address: o.address,
    externalOrderId: o.darazOrderId,
    orderDate: o.orderedAt,
    orderSourceId: data.sourceIds.orderSourceId,
    paymentSourceId: data.sourceIds.paymentSourceId,
    items: o.items.map((l) => {
      const link = data.links[l.sku]
      return {
        productName: link?.productName || l.name.slice(0, 80),
        quantity: l.quantity,
        soldPrice: l.price,
        costPrice: link ? link.costPrice : null,
        categoryId: link?.categoryId || null,
        supplierId: link?.supplierId || null,
        darazSku: l.sku,
      }
    }),
  }
}

// Orders page: "Daraz" button with the number of new Daraz orders; opens the Daraz Inbox
export default function DarazInboxButton({ onAdd, refreshKey = 0 }: { onAdd: (prefill: OrderPrefill) => void; refreshKey?: number }) {
  const [open, setOpen] = useState(false)
  const [count, setCount] = useState<number | null>(null)
  const [show, setShow] = useState(false) // hidden until Daraz is set up

  const loadCount = useCallback(() => {
    fetch('/api/daraz/orders?view=new', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: InboxData | null) => {
        if (!d) return
        setShow(d.configured)
        setCount(d.counts.new)
      })
      .catch(() => null)
  }, [])

  useEffect(() => loadCount(), [loadCount, refreshKey])

  if (!show) return null
  return (
    <>
      <button
        onClick={() => setOpen(true)}
        title="Daraz Inbox: new orders from Daraz"
        className="shrink-0 flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-600 hover:border-slate-300 hover:text-slate-900 transition whitespace-nowrap"
      >
        <ShoppingBag className="h-4 w-4 text-orange-500" />
        Daraz
        {!!count && (
          <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-orange-500 text-white text-[10px] font-bold flex items-center justify-center">{count}</span>
        )}
      </button>
      {open && (
        <DarazInbox
          onClose={() => {
            setOpen(false)
            loadCount()
          }}
          onAdd={(p) => {
            setOpen(false)
            onAdd(p)
          }}
        />
      )}
    </>
  )
}

function DarazInbox({ onClose, onAdd }: { onClose: () => void; onAdd: (prefill: OrderPrefill) => void }) {
  const [view, setView] = useState<View>('new')
  const [data, setData] = useState<InboxData | null>(null)
  const [loading, setLoading] = useState(true)
  const [syncing, setSyncing] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async (v: View) => {
    setLoading(true)
    try {
      const r = await fetch(`/api/daraz/orders?view=${v}`, { cache: 'no-store' })
      const d = await r.json()
      if (!r.ok) throw new Error(d.error || 'Could not load the Daraz Inbox')
      setData(d)
      setError(null)
    } catch (e: any) {
      setError(e.message)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    load(view)
  }, [load, view])

  const sync = async (days?: number) => {
    setSyncing(true)
    try {
      const r = await fetch(`/api/daraz/sync${days ? `?days=${days}` : ''}`, { method: 'POST' })
      const d = await r.json()
      if (!r.ok) throw new Error(d.error || 'Daraz sync failed')
      toast.success(
        `Daraz: ${d.created} new, ${d.updated} updated${d.moved ? `, ${d.moved} order${d.moved > 1 ? 's' : ''} moved along` : ''}`
      )
      if (d.labels?.saved) toast.success(`${d.labels.saved} shipping label${d.labels.saved > 1 ? 's' : ''} saved to order photos`)
      if (d.errors?.length) toast.error(`${d.errors.length} problem(s): ${d.errors[0]}`)
      await load(view)
    } catch (e: any) {
      toast.error(e.message)
    } finally {
      setSyncing(false)
    }
  }

  const [labelBusy, setLabelBusy] = useState<string | null>(null)
  const saveLabel = async (o: InboxOrder) => {
    setLabelBusy(o.id)
    try {
      const r = await fetch(`/api/daraz/orders/${o.id}/label`, { method: 'POST' })
      const d = await r.json()
      if (!r.ok) throw new Error(d.error || d.message || 'Could not get the label')
      toast.success(d.message)
      load(view)
    } catch (e: any) {
      toast.error(e.message)
    } finally {
      setLabelBusy(null)
    }
  }

  const setIgnored = async (o: InboxOrder, ignored: boolean) => {
    const r = await fetch(`/api/daraz/orders/${o.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ignored }),
    })
    if (!r.ok) return toast.error('Could not save')
    toast.success(ignored ? 'Hidden from the inbox' : 'Back in the inbox')
    load(view)
  }

  const tabs: { v: View; label: string }[] = [
    { v: 'new', label: 'New' },
    { v: 'added', label: 'Added' },
    { v: 'ignored', label: 'Ignored' },
    { v: 'returns', label: 'Returns' },
    { v: 'all', label: 'All' },
  ]

  return createPortal(
    <div className="fixed inset-0 z-[60] flex items-stretch justify-end">
      <div className="absolute inset-0 bg-slate-900/40 backdrop-blur-sm" onClick={onClose} />
      <div className="relative flex h-full w-full max-w-2xl flex-col bg-slate-50 shadow-2xl">
        {/* Header */}
        <div className="flex items-center gap-3 border-b border-slate-200 bg-white px-4 py-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-orange-200 bg-orange-50 text-orange-600">
            <ShoppingBag className="h-4 w-4" />
          </div>
          <div className="min-w-0 flex-1">
            <h2 className="text-sm font-bold text-slate-900">Daraz Inbox</h2>
            <p className="text-[11px] text-slate-500">
              {data?.lastSync ? `Last sync ${when(data.lastSync)}` : 'Not synced yet'} · Add an order to put it in your order list
            </p>
          </div>
          <button
            onClick={() => sync()}
            disabled={syncing || !data?.connected}
            className="flex items-center gap-1.5 rounded-xl bg-orange-500 px-3 py-2 text-xs font-bold text-white hover:bg-orange-600 disabled:opacity-50"
          >
            <RefreshCw className={`h-4 w-4 ${syncing ? 'animate-spin' : ''}`} /> {syncing ? 'Syncing…' : 'Sync Daraz'}
          </button>
          <button onClick={onClose} className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700" aria-label="Close">
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Tabs */}
        <div className="flex items-center gap-1 border-b border-slate-200 bg-white px-4 py-2">
          {tabs.map((t) => (
            <button
              key={t.v}
              onClick={() => setView(t.v)}
              className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold ${
                view === t.v ? 'bg-slate-900 text-white' : 'text-slate-500 hover:bg-slate-100'
              }`}
            >
              {t.label}
              {data && <span className="text-[10px] opacity-70">{data.counts[t.v]}</span>}
            </button>
          ))}
          <button
            onClick={() => sync(30)}
            disabled={syncing || !data?.connected}
            title="Pull the last 30 days from Daraz again"
            className="ml-auto text-[11px] font-semibold text-slate-400 hover:text-slate-700 disabled:opacity-50"
          >
            Re-sync 30 days
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-2.5 overflow-y-auto p-4">
          {error && <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">{error}</div>}
          {data && !data.connected && (
            <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              Daraz is not connected. Open Settings → Daraz → Connect Daraz.
            </div>
          )}
          {loading && !data && <div className="text-xs text-slate-400">Loading…</div>}
          {view === 'returns' && data?.returnSummary && data.orders.length > 0 && (
            <div className="grid gap-2 sm:grid-cols-2">
              <div className="rounded-xl border border-rose-200 bg-white p-3">
                <div className="mb-1.5 text-[11px] font-bold uppercase tracking-wide text-rose-700">Why they came back</div>
                {data.returnSummary.reasons.map((r) => (
                  <div key={r.reason} className="flex justify-between gap-2 text-xs text-slate-700">
                    <span className="min-w-0 truncate" title={r.reason}>{r.reason}</span>
                    <b className="shrink-0 font-mono">{r.count}</b>
                  </div>
                ))}
              </div>
              <div className="rounded-xl border border-slate-200 bg-white p-3">
                <div className="mb-1.5 text-[11px] font-bold uppercase tracking-wide text-slate-500">Products returned</div>
                {data.returnSummary.products.slice(0, 8).map((p) => (
                  <div key={p.sku} className="flex justify-between gap-2 text-xs text-slate-700">
                    <span className="min-w-0 truncate" title={p.name}>{p.name}</span>
                    <b className="shrink-0 font-mono">{p.count}</b>
                  </div>
                ))}
              </div>
            </div>
          )}
          {data && !data.orders.length && (
            <div className="rounded-xl border border-dashed border-slate-200 bg-white p-10 text-center text-xs text-slate-400">
              {view === 'new' ? 'No new Daraz orders. Press Sync Daraz to check.' : 'Nothing here.'}
            </div>
          )}

          {data?.orders.map((o) => (
            <div key={o.id} className={`rounded-xl border bg-white p-3 shadow-sm ${o.added ? 'border-emerald-200' : 'border-slate-200'}`}>
              <div className="flex flex-wrap items-center gap-2 text-[11px]">
                <span className="font-mono font-bold text-slate-700">{o.darazOrderId}</span>
                <span className={`rounded-md border px-1.5 py-px font-semibold ${STATUS_TONE[o.status] || 'border-slate-200 bg-slate-50 text-slate-600'}`}>
                  {o.statusWord}
                </span>
                <span className="text-slate-400">{when(o.orderedAt)}</span>
                {o.paymentMethod && <span className="text-slate-400">· {o.paymentMethod}</span>}
                <span className="ml-auto font-mono text-sm font-bold text-slate-900">{rs(o.total)}</span>
              </div>

              <div className="mt-2 space-y-1.5">
                {o.items.map((l, i) => {
                  const link = data.links[l.sku]
                  return (
                    <div key={i} className="flex items-center gap-2">
                      {l.image ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={l.image} alt="" className="h-10 w-10 shrink-0 rounded-lg border border-slate-200 object-cover" />
                      ) : (
                        <div className="h-10 w-10 shrink-0 rounded-lg bg-slate-100" />
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-xs font-semibold text-slate-800" title={l.name}>
                          {l.name}
                        </div>
                        <div className="truncate text-[11px] text-slate-500">
                          {l.variation ? `${l.variation} · ` : ''}SKU {l.sku}
                          {link && <span className="text-emerald-700"> · our: {link.productName} (cost {rs(link.costPrice)})</span>}
                        </div>
                      </div>
                      <div className="shrink-0 text-right font-mono text-[11px] text-slate-600">
                        {l.quantity} × {rs(l.price)}
                      </div>
                    </div>
                  )
                })}
              </div>

              {o.returnReasons.length > 0 && (
                <div className="mt-2 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-[11px] text-rose-800">
                  <span className="flex items-center gap-1 font-bold">
                    <Undo2 className="h-3.5 w-3.5" /> Return reason
                  </span>
                  {o.returnReasons.map((r, i) => (
                    <div key={i}>
                      {r.reason}
                      {r.status ? <span className="text-rose-500"> · {r.status}</span> : null}
                    </div>
                  ))}
                </div>
              )}

              <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500">
                <span className="flex min-w-0 items-center gap-1">
                  <MapPin className="h-3 w-3 shrink-0 text-emerald-500" />
                  <b className="text-slate-700">{o.customerName}</b>, {o.city}
                </span>
                {o.phone && (
                  <span className="flex items-center gap-1">
                    <Phone className="h-3 w-3" /> {o.phone}
                  </span>
                )}
              </div>

              <div className="mt-2.5 flex items-center gap-2">
                {o.added ? (
                  <span className="flex items-center gap-1 text-xs font-bold text-emerald-700">
                    <CheckCircle2 className="h-4 w-4" /> In your orders{o.addedOrderNo ? ` as #${o.addedOrderNo}` : ''}
                  </span>
                ) : null}
                {o.added && (o.labelSavedAt ? (
                  <span className="ml-auto flex items-center gap-1 text-[11px] font-semibold text-slate-500">
                    <FileText className="h-3.5 w-3.5" /> Label saved
                  </span>
                ) : ['ready_to_ship', 'shipped', 'delivered'].includes(o.status) ? (
                  <button
                    onClick={() => saveLabel(o)}
                    disabled={labelBusy === o.id}
                    className="ml-auto flex items-center gap-1.5 rounded-xl border border-orange-200 bg-orange-50 px-3 py-1.5 text-xs font-semibold text-orange-700 hover:bg-orange-100 disabled:opacity-50"
                  >
                    <FileText className="h-4 w-4" /> {labelBusy === o.id ? 'Getting label…' : 'Save label'}
                  </button>
                ) : null)}
                {!o.added && (
                  <>
                    <button
                      onClick={() => onAdd(toPrefill(o, data))}
                      className="flex items-center gap-1.5 rounded-xl bg-emerald-500 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-600"
                    >
                      <Plus className="h-4 w-4" /> Add
                    </button>
                    {o.ignored ? (
                      <button
                        onClick={() => setIgnored(o, false)}
                        className="flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50"
                      >
                        <Eye className="h-4 w-4" /> Bring back
                      </button>
                    ) : (
                      <button
                        onClick={() => setIgnored(o, true)}
                        className="flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-500 hover:bg-slate-50"
                      >
                        <EyeOff className="h-4 w-4" /> Ignore
                      </button>
                    )}
                  </>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>,
    document.body
  )
}
