'use client'

import { useEffect, useState } from 'react'

// Browser side: is the Leopards API on (Settings → Leopards)? Asked once per page load.
let ask: Promise<boolean> | null = null
export const fetchLeopardsOn = (fresh = false): Promise<boolean> => {
  if (!ask || fresh)
    ask = fetch('/api/leopards/settings', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => Boolean(d?.active))
      .catch(() => true)
  return ask
}

// null while loading
export function useLeopardsOn(): boolean | null {
  const [on, setOn] = useState<boolean | null>(null)
  useEffect(() => {
    let live = true
    fetchLeopardsOn().then((v) => live && setOn(v))
    return () => {
      live = false
    }
  }, [])
  return on
}
