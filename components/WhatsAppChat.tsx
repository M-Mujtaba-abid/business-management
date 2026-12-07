'use client'

import React, { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { MessageCircle, X, RefreshCw, Smartphone, Search, Send, ArrowLeft, Loader2 } from 'lucide-react'
import { toast } from 'sonner'

interface ChatMessage {
  id: string
  direction: 'IN' | 'OUT'
  body: string
  orderNo: number | null
  manual: boolean
  createdAt: string
}

interface Conversation {
  phone: string
  customerPhone: string
  customerName: string | null
  products: string | null
  orderNo: number | null
  lastBody: string
  lastDirection: 'IN' | 'OUT'
  lastAt: string
  total: number
  optedOut?: boolean
}

// Who to open: from an order's Chat button, or a row in the list
export interface ChatTarget {
  phone: string
  name?: string | null
  orderNo?: number | null
  products?: string | null
}

const OPEN_EVENT = 'open-whatsapp-chat'

// Opens the Chats panel (from anywhere), on this customer's chat if given
export function openChat(target?: ChatTarget) {
  window.dispatchEvent(new CustomEvent(OPEN_EVENT, { detail: target || null }))
}

// Same as the server's toWaPhone: 0300-1234567 → 923001234567
const digits = (p: string) => {
  let d = p.replace(/\D/g, '')
  if (d.startsWith('00')) d = d.slice(2)
  if (d.length === 11 && d.startsWith('0')) return `92${d.slice(1)}`
  if (d.length === 10 && d.startsWith('3')) return `92${d}`
  return d
}
const time = (d: string) => new Date(d).toLocaleTimeString('en-GB', { hour: 'numeric', minute: '2-digit', hour12: true })
const day = (d: string) => {
  const date = new Date(d)
  const today = new Date()
  const yesterday = new Date(Date.now() - 86400000)
  if (date.toDateString() === today.toDateString()) return 'Today'
  if (date.toDateString() === yesterday.toDateString()) return 'Yesterday'
  return date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
}
const when = (d: string) => {
  const date = new Date(d)
  return date.toDateString() === new Date().toDateString()
    ? date.toLocaleTimeString('en-GB', { hour: 'numeric', minute: '2-digit', hour12: true })
    : date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
}

// WhatsApp *bold* → <strong>, keeps line breaks
function formatBody(text: string) {
  return text.split(/(\*[^*\n]+\*)/g).map((part, i) =>
    part.length > 2 && part.startsWith('*') && part.endsWith('*') ? <strong key={i}>{part.slice(1, -1)}</strong> : part,
  )
}

// One conversation: messages (refresh every 8s) + reply box
function ChatThread({ target, onBack, onSent }: { target: ChatTarget; onBack: () => void; onSent: () => void }) {
  const [messages, setMessages] = useState<ChatMessage[] | null>(null)
  const [optedOut, setOptedOut] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)
  const bottomRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const lastCount = useRef(0)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const res = await fetch(`/api/whatsapp/chat?phone=${encodeURIComponent(target.phone)}`, { cache: 'no-store' })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Could not load the chat')
      setMessages(data.messages)
      setOptedOut(Boolean(data.optedOut))
      setError(null)
    } catch (e: any) {
      setError(e.message || 'Could not load the chat')
    } finally {
      setLoading(false)
    }
  }, [target.phone])

  useEffect(() => {
    setMessages(null)
    lastCount.current = 0
    setText('')
    load()
    const id = setInterval(load, 8000)
    inputRef.current?.focus()
    return () => clearInterval(id)
  }, [load])

  // Scroll to the newest message when new ones arrive
  useEffect(() => {
    if (messages && messages.length !== lastCount.current) {
      lastCount.current = messages.length
      bottomRef.current?.scrollIntoView({ block: 'end' })
    }
  }, [messages])

  const send = async () => {
    const body = text.trim()
    if (!body || sending) return
    setSending(true)
    try {
      const res = await fetch('/api/whatsapp/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone: target.phone, text: body, orderNo: target.orderNo ?? null }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Could not send')
      setText('')
      setMessages((prev) => [...(prev || []), data.message])
      onSent()
    } catch (e: any) {
      toast.error(e.message)
    } finally {
      setSending(false)
      inputRef.current?.focus()
    }
  }

  const allowAgain = async () => {
    if (!confirm('Allow automatic order messages to this customer again?')) return
    const res = await fetch('/api/whatsapp/optout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phone: target.phone, optedOut: false }),
    })
    if (res.ok) setOptedOut(false)
    else toast.error('Could not update')
  }

  let lastDay = ''
  return (
    <div className="flex h-full min-w-0 flex-1 flex-col">
      {/* Header */}
      <div className="flex items-center gap-3 border-b border-slate-200 bg-white px-3 py-2.5">
        <button onClick={onBack} className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 md:hidden" aria-label="Back">
          <ArrowLeft className="h-5 w-5" />
        </button>
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-emerald-100 text-sm font-bold text-emerald-700">
          {(target.name || '?').trim().charAt(0).toUpperCase()}
        </div>
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-semibold text-slate-900">{target.name || `+${digits(target.phone)}`}</div>
          <div className="truncate text-[11px] text-slate-500">
            +{digits(target.phone)}
            {target.orderNo ? ` · Order #${target.orderNo}` : ''}
            {target.products ? ` · ${target.products}` : ''}
          </div>
        </div>
        <button onClick={load} className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100" title="Refresh">
          <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
        </button>
      </div>

      {optedOut && (
        <div className="flex items-center justify-between gap-2 border-b border-rose-200 bg-rose-50 px-4 py-2 text-[11px] text-rose-800">
          <span>This customer replied STOP: no automatic messages go to them (your own replies still do).</span>
          <button type="button" onClick={allowAgain} className="shrink-0 font-semibold underline hover:text-rose-950">
            Allow again
          </button>
        </div>
      )}

      {/* Messages */}
      <div className="flex-1 space-y-1.5 overflow-y-auto bg-[#efeae2] px-3 py-3">
        {error && <div className="rounded-lg bg-white py-2 text-center text-xs text-rose-600">{error}</div>}
        {!messages && !error && <div className="py-8 text-center text-xs text-slate-500">Loading chat…</div>}
        {messages && messages.length === 0 && (
          <div className="rounded-lg bg-white/80 px-4 py-6 text-center text-xs text-slate-500">No messages with this customer yet. Write the first one below.</div>
        )}
        {messages?.map((m) => {
          const d = day(m.createdAt)
          const showDay = d !== lastDay
          lastDay = d
          const out = m.direction === 'OUT'
          const failed = m.body.startsWith('⚠️ Not sent:')
          return (
            <React.Fragment key={m.id}>
              {showDay && (
                <div className="flex justify-center py-1.5">
                  <span className="rounded-md bg-white/90 px-2 py-0.5 text-[10px] font-semibold text-slate-600 shadow-sm">{d}</span>
                </div>
              )}
              <div className={`flex ${out ? 'justify-end' : 'justify-start'}`}>
                <div
                  className={`max-w-[80%] whitespace-pre-wrap break-words rounded-lg px-2.5 py-1.5 text-[13px] leading-snug text-slate-900 shadow-sm ${
                    failed ? 'bg-rose-50 ring-1 ring-rose-200' : out ? 'rounded-tr-none bg-[#d9fdd3]' : 'rounded-tl-none bg-white'
                  }`}
                >
                  {formatBody(m.body)}
                  <div className="mt-0.5 flex items-center justify-end gap-1.5 text-[10px] text-slate-500">
                    {m.manual && (
                      <span className="inline-flex items-center gap-0.5" title="Typed on the business phone">
                        <Smartphone className="h-2.5 w-2.5" /> phone
                      </span>
                    )}
                    {m.orderNo && <span>#{m.orderNo}</span>}
                    <span>{time(m.createdAt)}</span>
                  </div>
                </div>
              </div>
            </React.Fragment>
          )
        })}
        <div ref={bottomRef} />
      </div>

      {/* Reply */}
      <div className="flex items-end gap-2 border-t border-slate-200 bg-white px-3 py-2.5">
        <textarea
          ref={inputRef}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault()
              send()
            }
          }}
          rows={1}
          placeholder="Type a reply… (Enter to send, Shift+Enter for a new line)"
          className="max-h-32 min-h-[40px] flex-1 resize-none rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm focus:border-emerald-500 focus:bg-white focus:outline-none"
        />
        <button
          onClick={send}
          disabled={sending || !text.trim()}
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-40"
          aria-label="Send"
        >
          {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
        </button>
      </div>
    </div>
  )
}

// Chats panel: opens next to the app's sidebar. Left: customers (name + products), right: the chat with a reply box.
// Mounted once on the page; opened by openChat() (order Chat buttons, WhatsApp page).
export default function ChatsPanel() {
  const [open, setOpen] = useState(false)
  const [list, setList] = useState<Conversation[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [current, setCurrent] = useState<ChatTarget | null>(null)

  const loadList = useCallback(async () => {
    try {
      const res = await fetch('/api/whatsapp/chat', { cache: 'no-store' })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Could not load chats')
      setList(data.conversations)
      setError(null)
    } catch (e: any) {
      setError(e.message)
    }
  }, [])

  useEffect(() => {
    const onOpen = (e: Event) => {
      const target = (e as CustomEvent<ChatTarget | null>).detail
      setOpen(true)
      if (target?.phone) setCurrent({ ...target, phone: digits(target.phone) })
    }
    window.addEventListener(OPEN_EVENT, onOpen)
    return () => window.removeEventListener(OPEN_EVENT, onOpen)
  }, [])

  useEffect(() => {
    if (!open) return
    loadList()
    const id = setInterval(loadList, 20000)
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    window.addEventListener('keydown', onKey)
    return () => {
      clearInterval(id)
      window.removeEventListener('keydown', onKey)
    }
  }, [open, loadList])

  if (!open) return null

  const q = query.trim().toLowerCase()
  const qDigits = q.replace(/\D/g, '')
  let shown = (list || []).filter(
    (c) =>
      !q ||
      c.customerName?.toLowerCase().includes(q) ||
      c.products?.toLowerCase().includes(q) ||
      (qDigits && c.phone.includes(qDigits.replace(/^0/, ''))) ||
      String(c.orderNo || '').includes(q.replace('#', '')),
  )
  // Opened from an order that has no chat yet: show it at the top
  if (current && !shown.some((c) => c.phone === current.phone) && !q) {
    shown = [
      {
        phone: current.phone,
        customerPhone: `+${current.phone}`,
        customerName: current.name || null,
        products: current.products || null,
        orderNo: current.orderNo ?? null,
        lastBody: 'New chat',
        lastDirection: 'OUT',
        lastAt: new Date().toISOString(),
        total: 0,
      },
      ...shown,
    ]
  }

  const pick = (c: Conversation) =>
    setCurrent({ phone: c.phone, name: c.customerName, orderNo: c.orderNo, products: c.products })

  return createPortal(
    <div className="fixed inset-y-0 right-0 left-0 z-[65] flex bg-white shadow-2xl lg:left-60 lg:border-l lg:border-slate-200">
      {/* Customers */}
      <aside className={`${current ? 'hidden md:flex' : 'flex'} w-full shrink-0 flex-col border-r border-slate-200 bg-white md:w-80`}>
        <div className="flex items-center gap-2 border-b border-slate-200 px-3 py-3">
          <MessageCircle className="h-5 w-5 text-emerald-600" />
          <h2 className="flex-1 text-sm font-bold text-slate-900">Chats</h2>
          <button onClick={loadList} className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100" title="Refresh">
            <RefreshCw className="h-4 w-4" />
          </button>
          <button onClick={() => setOpen(false)} className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100" aria-label="Close" title="Close (Esc)">
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="border-b border-slate-100 px-3 py-2">
          <div className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1.5">
            <Search className="h-3.5 w-3.5 text-slate-400" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Name, product, phone or order #"
              className="w-full bg-transparent text-xs focus:outline-none"
            />
          </div>
        </div>
        <ul className="flex-1 divide-y divide-slate-100 overflow-y-auto">
          {error && <li className="px-4 py-3 text-xs text-rose-600">{error}</li>}
          {!list && !error && <li className="px-4 py-6 text-xs text-slate-400">Loading chats…</li>}
          {list && !shown.length && <li className="px-4 py-8 text-center text-xs text-slate-400">{list.length ? 'No chat matches.' : 'No chats yet.'}</li>}
          {shown.map((c) => {
            const active = current?.phone === c.phone
            return (
              <li key={c.phone}>
                <button
                  onClick={() => pick(c)}
                  className={`flex w-full items-start gap-2.5 px-3 py-2.5 text-left transition ${active ? 'bg-emerald-50' : 'hover:bg-slate-50'}`}
                >
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-emerald-100 text-sm font-bold text-emerald-700">
                    {(c.customerName || '?').trim().charAt(0).toUpperCase()}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate text-[13px] font-semibold text-slate-900">{c.customerName || c.customerPhone}</span>
                      {c.optedOut && <span className="shrink-0 rounded border border-rose-200 bg-rose-50 px-1 text-[9px] font-bold text-rose-700">STOP</span>}
                      <span className="ml-auto shrink-0 text-[10px] text-slate-400">{when(c.lastAt)}</span>
                    </div>
                    {c.products && (
                      <div className="truncate text-[11px] font-medium text-slate-600" title={c.products}>
                        {c.orderNo ? `#${c.orderNo} · ` : ''}
                        {c.products}
                      </div>
                    )}
                    <div className="flex items-center gap-1.5">
                      <p className="flex-1 truncate text-[11px] text-slate-400">
                        {c.lastDirection === 'OUT' && 'You: '}
                        {c.lastBody.replace(/\s+/g, ' ')}
                      </p>
                      {c.lastDirection === 'IN' && <span className="h-2 w-2 shrink-0 rounded-full bg-emerald-500" title="Customer wrote last" />}
                    </div>
                  </div>
                </button>
              </li>
            )
          })}
        </ul>
      </aside>

      {/* Chat */}
      {current ? (
        <ChatThread key={current.phone} target={current} onBack={() => setCurrent(null)} onSent={loadList} />
      ) : (
        <div className="hidden flex-1 flex-col items-center justify-center gap-2 bg-[#efeae2] text-sm text-slate-500 md:flex">
          <MessageCircle className="h-10 w-10 text-slate-400" />
          Pick a customer on the left to open the chat.
        </div>
      )}
    </div>,
    document.body,
  )
}

// Small "Chat" button for an order: opens the Chats panel on this customer
export function WhatsAppChatButton({
  phone,
  customerName,
  orderNo,
  products,
  compact,
}: {
  phone?: string | null
  customerName?: string | null
  orderNo?: number | null
  products?: string | null
  compact?: boolean
}) {
  if (!phone) return null
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation()
        openChat({ phone, name: customerName, orderNo, products })
      }}
      title="Open the WhatsApp chat with this customer"
      className="inline-flex items-center gap-1 whitespace-nowrap rounded-full border border-emerald-500/30 bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-700 transition hover:bg-emerald-100"
    >
      <MessageCircle className="h-3 w-3" />
      {!compact && 'Chat'}
    </button>
  )
}
