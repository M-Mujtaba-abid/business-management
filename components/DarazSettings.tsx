'use client'

import React, { useCallback, useEffect, useState } from 'react'
import { ShoppingBag, Link2, Unlink, CheckCircle2, AlertTriangle, RefreshCw } from 'lucide-react'
import { toast } from 'sonner'

interface DarazStatus {
  configured: boolean
  connected: boolean
  account: string | null
  sellerId: string | null
  connectedAt: string | null
  expiresAt: string | null
  refreshExpiresAt: string | null
  loginExpired: boolean
  check?: { ok: boolean; shop?: string | null; email?: string | null; error?: string; code?: string | null }
}

const day = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '—'

// Settings → Daraz: connect the Daraz seller account (Fancy Store Sync app), see if it works, disconnect
export default function DarazSettings() {
  const [status, setStatus] = useState<DarazStatus | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async (check = false) => {
    setBusy(true)
    try {
      const r = await fetch(`/api/daraz/status${check ? '?check=1' : ''}`, { cache: 'no-store' })
      const d = await r.json()
      if (!r.ok) throw new Error(d.error || 'Could not load')
      setStatus(d)
      setError(null)
      return d as DarazStatus
    } catch (e: any) {
      setError(e.message)
      return null
    } finally {
      setBusy(false)
    }
  }, [])

  useEffect(() => {
    // Back from the Daraz login page: show the result once, then clean the address bar
    const url = new URL(window.location.href)
    const result = url.searchParams.get('daraz')
    if (result) {
      if (result === 'connected') toast.success('Daraz connected')
      else toast.error(url.searchParams.get('darazMsg') || 'Could not connect Daraz')
      url.searchParams.delete('daraz')
      url.searchParams.delete('darazMsg')
      window.history.replaceState(null, '', url.toString())
    }
    load(result === 'connected')
  }, [load])

  const disconnect = async () => {
    if (!confirm('Disconnect Daraz? Orders will stop coming from Daraz until you connect again.')) return
    setBusy(true)
    try {
      await fetch('/api/daraz/status', { method: 'DELETE' })
      toast.success('Daraz disconnected')
      await load()
    } finally {
      setBusy(false)
    }
  }

  const test = async () => {
    const d = await load(true)
    if (d?.check?.ok) toast.success(`Daraz works${d.check.shop ? `: ${d.check.shop}` : ''}`)
    else if (d?.check) toast.error(d.check.error || 'Daraz check failed')
  }

  return (
    <section className="rounded-2xl border border-slate-200 bg-white shadow-sm overflow-hidden">
      <div className="flex items-center gap-3 px-4 py-3 border-b border-slate-100">
        <div className="h-9 w-9 rounded-xl bg-orange-50 border border-orange-200 text-orange-600 flex items-center justify-center shrink-0">
          <ShoppingBag className="h-4 w-4" />
        </div>
        <div className="flex-1 min-w-0">
          <h2 className="text-sm font-bold text-slate-900">Daraz</h2>
          <p className="text-[11px] text-slate-500">Connect your Daraz seller account so orders, statuses and payouts come in by themselves.</p>
        </div>
        {status?.connected && !status.loginExpired && (
          <span className="flex items-center gap-1 text-xs font-bold text-emerald-700">
            <CheckCircle2 className="h-4 w-4" /> Connected
          </span>
        )}
      </div>

      <div className="px-4 py-3 space-y-3 text-xs">
        {error && <div className="text-rose-600">{error}</div>}
        {!status && !error && <div className="text-slate-400">Loading…</div>}

        {status && !status.configured && (
          <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-amber-900">
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
            <span>
              DARAZ_APP_KEY and DARAZ_APP_SECRET are not set on the server. Add them in Vercel → Settings → Environment Variables, then redeploy.
            </span>
          </div>
        )}

        {status?.configured && (
          <>
            {status.connected ? (
              <div className="grid gap-1 sm:grid-cols-2">
                <div>
                  <span className="text-slate-400">Account: </span>
                  <b className="text-slate-700">{status.check?.shop || status.account || '—'}</b>
                </div>
                <div>
                  <span className="text-slate-400">Seller ID: </span>
                  <b className="font-mono text-slate-700">{status.sellerId || '—'}</b>
                </div>
                <div>
                  <span className="text-slate-400">Connected on: </span>
                  <b className="text-slate-700">{day(status.connectedAt)}</b>
                </div>
                <div>
                  <span className="text-slate-400">Login valid until: </span>
                  <b className={status.loginExpired ? 'text-rose-600' : 'text-slate-700'}>{day(status.refreshExpiresAt)}</b>
                </div>
              </div>
            ) : (
              <p className="text-slate-500">Not connected yet. Press Connect, log in with your Daraz seller account and approve “Fancy Store Sync”.</p>
            )}

            {status.loginExpired && (
              <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-rose-800">
                <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                <span>The Daraz login has run out. Press Connect again.</span>
              </div>
            )}

            {status.check && !status.check.ok && (
              <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-rose-800">
                <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                <span>
                  Daraz check failed: {status.check.error}
                  {status.check.code ? ` (${status.check.code})` : ''}
                </span>
              </div>
            )}

            <div className="flex flex-wrap gap-2">
              <a
                href="/api/daraz/connect"
                className="flex items-center gap-1.5 rounded-xl bg-orange-500 px-3 py-2 font-bold text-white hover:bg-orange-600"
              >
                <Link2 className="h-4 w-4" /> {status.connected ? 'Connect again' : 'Connect Daraz'}
              </a>
              {status.connected && (
                <>
                  <button
                    onClick={test}
                    disabled={busy}
                    className="flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-60"
                  >
                    <RefreshCw className={`h-4 w-4 ${busy ? 'animate-spin' : ''}`} /> Test connection
                  </button>
                  <button
                    onClick={disconnect}
                    disabled={busy}
                    className="flex items-center gap-1.5 rounded-xl border border-rose-200 bg-white px-3 py-2 font-semibold text-rose-600 hover:bg-rose-50 disabled:opacity-60"
                  >
                    <Unlink className="h-4 w-4" /> Disconnect
                  </button>
                </>
              )}
            </div>
          </>
        )}
      </div>
    </section>
  )
}
