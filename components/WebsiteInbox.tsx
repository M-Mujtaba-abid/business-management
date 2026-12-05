'use client'

import React, { useCallback, useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { Globe, RefreshCw, X, Plus, EyeOff, Eye, MapPin, Phone, CheckCircle2, Tag } from 'lucide-react'
import { toast } from 'sonner'
import type { OrderPrefill } from './ui/QuickOrderForm'

interface Line {
  productId: number | null
  variantId: number | null
  name: string
  variant: string | null
  sku: string | null
  quantity: number
  price: number
  image: string | null
}

interface InboxOrder {
  id: string
  storeOrderId: number
  ref: string
  status: string
  orderedAt: string
  customerName: string
  phone: string | null
  email: string | null
  address: string
  city: string
  items: Line[]
  subtotal: number
  discount: number
  shippingFee: number
  total: number
  paymentMethod: string | null
  couponCode: string | null
  ignored: boolean
  added: boolean
  addedOrderNo: number | null
}

interface Link {
  sku: string
  productName: string
  categoryId: string | null
  supplierId: string | null
  costPrice: number
}

interface InboxData {
  configured: boolean
  canSync: boolean
  lastSync: string | null
  counts: { new: number; added: number; ignored: number; all: number }
  orders: InboxOrder[]
  links: Record<string, Link>
  sourceIds: { orderSourceId: string | null; codPaymentSourceId: string | null }
}

type View = 'new' | 'added' | 'ignored' | 'all'

const rs = (n: number) => `Rs. ${Math.round(n).toLocaleString()}`
const when = (iso: string) =>
  new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Asia/Karachi' })
const keyOf = (l: Line) => `web:${l.productId ?? 0}:${l.variantId ?? 0}`

const STATUS_TONE: Record<string, string> = {
  pending: 'bg-amber-50 text-amber-700 border-amber-200',
  processing: 'bg-sky-50 text-sky-700 border-sky-200',
  shipped: 'bg-blue-50 text-blue-700 border-blue-200',
  delivered: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  returned: 'bg-rose-50 text-rose-700 border-rose-200',
  cancelled: 'bg-slate-100 text-slate-500 border-slate-200',
}

// The order form starts filled in with the website order (product seen before → our name, category, supplier, cost).
// The order discount is spread over the items so the sold total matches what the customer pays (without delivery).
function toPrefill(o: InboxOrder, data: InboxData): OrderPrefill {
  const gross = o.items.reduce((s, l) => s + l.price * l.quantity, 0)
  const factor = gross > 0 && o.discount > 0 ? Math.max(0, (gross - o.discount) / gross) : 1
  const cod = !o.paymentMethod || /cod|cash/i.test(o.paymentMethod)
  return {
    customerName: o.customerName,
    customerPhone: o.phone || '',
    city: o.city,
    address: o.address,
    externalOrderId: o.ref,
    orderDate: o.orderedAt,
    orderSourceId: data.sourceIds.orderSourceId,
    paymentSourceId: cod ? data.sourceIds.codPaymentSourceId : null,
    items: o.items.map((l) => {
      const link = data.links[keyOf(l)]
      return {
        productName: link?.productName || `${l.name}${l.variant ? ` (${l.variant})` : ''}`.slice(0, 80),
        quantity: l.quantity,
        soldPrice: Math.round(l.price * factor),
        costPrice: link ? link.costPrice : null,
        categoryId: link?.categoryId || null,
        supplierId: link?.supplierId || null,
        darazSku: keyOf(l), // remembered after saving, like Daraz SKUs
      }
    }),
    photoUrls: Array.from(new Set(o.items.map((l) => l.image).filter((u): u is string => !!u))),
  }
}

// Orders page: "Website" button with the number of new website orders; opens the Website Inbox
export default function WebsiteInboxButton({ onAdd, refreshKey = 0 }: { onAdd: (prefill: OrderPrefill) => void; refreshKey?: number }) {
  const [open, setOpen] = useState(false)
  const [count, setCount] = useState<number | null>(null)
  const [show, setShow] = useState(false) // hidden until the website link is set up

  const loadCount = useCallback(() => {
    fetch('/api/website/inbox?view=new', { cache: 'no-store' })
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
        title="Website Inbox: new orders from fancystore.store"
        className="shrink-0 flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-600 hover:border-slate-300 hover:text-slate-900 transition whitespace-nowrap"
      >
        <Globe className="h-4 w-4 text-violet-500" />
        Website
        {!!count && (
          <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-violet-500 text-white text-[10px] font-bold flex items-center justify-center">{count}</span>
        )}
      </button>
      {open && (
        <WebsiteInbox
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

function WebsiteInbox({ onClose, onAdd }: { onClose: () => void; onAdd: (prefill: OrderPrefill) => void }) {
  const [view, setView] = useState<View>('new')
  const [data, setData] = useState<InboxData | null>(null)
  const [loading, setLoading] = useState(true)
  const [syncing, setSyncing] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async (v: View) => {
    setLoading(true)
    try {
      const r = await fetch(`/api/website/inbox?view=${v}`, { cache: 'no-store' })
      const d = await r.json()
      if (!r.ok) throw new Error(d.error || 'Could not load the Website Inbox')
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

  const sync = async () => {
    setSyncing(true)
    try {
      const r = await fetch('/api/website/sync', { method: 'POST' })
      const d = await r.json()
      if (!r.ok) throw new Error(d.error || 'Website sync failed')
      toast.success(`Website: ${d.added} new, ${d.received - d.added} updated`)
      if (d.errors?.length) toast.error(`${d.errors.length} problem(s): ${d.errors[0]}`)
      await load(view)
    } catch (e: any) {
      toast.error(e.message)
    } finally {
      setSyncing(false)
    }
  }

  const setIgnored = async (o: InboxOrder, ignored: boolean) => {
    const r = await fetch(`/api/website/inbox/${o.id}`, {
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
    { v: 'all', label: 'All' },
  ]

  return createPortal(
    <div className="fixed inset-0 z-[60] flex items-stretch justify-end">
      <div className="absolute inset-0 bg-slate-900/40 backdrop-blur-sm" onClick={onClose} />
      <div className="relative flex h-full w-full max-w-2xl flex-col bg-slate-50 shadow-2xl">
        {/* Header */}
        <div className="flex items-center gap-3 border-b border-slate-200 bg-white px-4 py-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-violet-200 bg-violet-50 text-violet-600">
            <Globe className="h-4 w-4" />
          </div>
          <div className="min-w-0 flex-1">
            <h2 className="text-sm font-bold text-slate-900">Website Inbox</h2>
            <p className="text-[11px] text-slate-500">
              fancystore.store orders arrive here by themselves · Add one to put it in your order list
            </p>
          </div>
          {data?.canSync && (
            <button
              onClick={sync}
              disabled={syncing}
              title={data.lastSync ? `Last sync ${when(data.lastSync)}` : 'Pull recent orders from the website'}
              className="flex items-center gap-1.5 rounded-xl bg-violet-500 px-3 py-2 text-xs font-bold text-white hover:bg-violet-600 disabled:opacity-50"
            >
              <RefreshCw className={`h-4 w-4 ${syncing ? 'animate-spin' : ''}`} /> {syncing ? 'Syncing…' : 'Sync'}
            </button>
          )}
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
        </div>

        {/* Body */}
        <div className="flex-1 space-y-2.5 overflow-y-auto p-4">
          {error && <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">{error}</div>}
          {loading && !data && <div className="text-xs text-slate-400">Loading…</div>}
          {data && !data.orders.length && (
            <div className="rounded-xl border border-dashed border-slate-200 bg-white p-10 text-center text-xs text-slate-400">
              {view === 'new' ? 'No new website orders.' : 'Nothing here.'}
            </div>
          )}

          {data?.orders.map((o) => (
            <div key={o.id} className={`rounded-xl border bg-white p-3 shadow-sm ${o.added ? 'border-emerald-200' : 'border-slate-200'}`}>
              <div className="flex flex-wrap items-center gap-2 text-[11px]">
                <span className="font-mono font-bold text-slate-700">#{o.storeOrderId}</span>
                <span className={`rounded-md border px-1.5 py-px font-semibold capitalize ${STATUS_TONE[o.status] || 'border-slate-200 bg-slate-50 text-slate-600'}`}>
                  {o.status}
                </span>
                <span className="text-slate-400">{when(o.orderedAt)}</span>
                {o.paymentMethod && <span className="text-slate-400">· {o.paymentMethod}</span>}
                <span className="ml-auto font-mono text-sm font-bold text-slate-900">{rs(o.total)}</span>
              </div>

              <div className="mt-2 space-y-1.5">
                {o.items.map((l, i) => {
                  const link = data.links[keyOf(l)]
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
                          {l.variant || (l.sku ? `SKU ${l.sku}` : '')}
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

              {(o.discount > 0 || o.shippingFee > 0) && (
                <div className="mt-1.5 flex flex-wrap justify-end gap-x-3 text-[11px] text-slate-500">
                  {o.discount > 0 && (
                    <span className="flex items-center gap-1 text-rose-600">
                      <Tag className="h-3 w-3" /> −{rs(o.discount)}
                      {o.couponCode ? ` (${o.couponCode})` : ''}
                    </span>
                  )}
                  {o.shippingFee > 0 && <span>Delivery {rs(o.shippingFee)}</span>}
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
              {o.address && <div className="mt-0.5 truncate text-[11px] text-slate-400" title={o.address}>{o.address}</div>}

              <div className="mt-2.5 flex items-center gap-2">
                {o.added ? (
                  <span className="flex items-center gap-1 text-xs font-bold text-emerald-700">
                    <CheckCircle2 className="h-4 w-4" /> In your orders{o.addedOrderNo ? ` as #${o.addedOrderNo}` : ''}
                  </span>
                ) : (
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
