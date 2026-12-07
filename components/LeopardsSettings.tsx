'use client'

import React, { useEffect, useState } from 'react'
import { Truck, AlertTriangle } from 'lucide-react'
import { toast } from 'sonner'
import { fetchLeopardsOn } from '@/lib/leopardsClient'

interface Status {
  configured: boolean
  on: boolean
  active: boolean
}

// Settings → Leopards: use our Leopards account's API, or not (e.g. a COD account without API)
export default function LeopardsSettings() {
  const [status, setStatus] = useState<Status | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    fetch('/api/leopards/settings', { cache: 'no-store' })
      .then((r) => r.json())
      .then(setStatus)
      .catch(() => null)
  }, [])

  const toggle = async () => {
    if (!status) return
    const on = !status.on
    setBusy(true)
    try {
      const r = await fetch('/api/leopards/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ on }),
      })
      const d = await r.json()
      if (!r.ok) throw new Error(d.error || 'Could not save')
      setStatus(d)
      fetchLeopardsOn(true) // buttons on other pages follow
      toast.success(on ? 'Leopards API is on' : 'Leopards API is off')
    } catch (e: any) {
      toast.error(e.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="rounded-2xl border border-slate-200 bg-white shadow-sm overflow-hidden">
      <div className="flex items-center gap-3 px-4 py-3 border-b border-slate-100">
        <div className="h-9 w-9 rounded-xl bg-amber-50 border border-amber-200 text-amber-600 flex items-center justify-center shrink-0">
          <Truck className="h-4 w-4" />
        </div>
        <div className="flex-1 min-w-0">
          <h2 className="text-sm font-bold text-slate-900">Leopards API</h2>
          <p className="text-[11px] text-slate-500">Use our Leopards account&apos;s API for tracking, booking and payments.</p>
        </div>
        {status && (
          <button
            onClick={toggle}
            disabled={busy}
            role="switch"
            aria-checked={status.on}
            title={status.on ? 'Switch off' : 'Switch on'}
            className={`relative h-6 w-11 shrink-0 rounded-full transition disabled:opacity-50 ${status.on ? 'bg-emerald-500' : 'bg-slate-300'}`}
          >
            <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${status.on ? 'left-[22px]' : 'left-0.5'}`} />
          </button>
        )}
      </div>

      <div className="px-4 py-3 space-y-2 text-xs text-slate-600">
        {!status && <div className="text-slate-400">Loading…</div>}
        {status?.on && !status.configured && (
          <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-amber-900">
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
            <span>LEOPARDS_API_KEY and LEOPARDS_API_PASSWORD are not set on the server, so nothing goes to Leopards yet.</span>
          </div>
        )}
        {status &&
          (status.on ? (
            <ul className="list-disc space-y-0.5 pl-4">
              <li>Parcel status (Dispatched / Delivered / Returned) updates by itself</li>
              <li>Book parcels and print slips from the order</li>
              <li>Leopards payments are checked</li>
              <li>Customers get the tracking number and the tracking page link</li>
            </ul>
          ) : (
            <ul className="list-disc space-y-0.5 pl-4">
              <li>Nothing is sent to or asked from Leopards</li>
              <li>Type the tracking number into the order yourself, and move statuses yourself</li>
              <li>Customers get the tracking number only (no link)</li>
            </ul>
          ))}
      </div>
    </section>
  )
}
