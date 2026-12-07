import prisma from '@/lib/prisma'
import { leopardsEnabled } from '@/lib/leopards'

// Settings → Leopards switch (AppSetting "leopards.api", on unless set to 'false').
//  ON : our Leopards account's API is used: tracking checks, push updates, booking from the app,
//       payments, and the tracking page link in customer messages.
//  OFF: no Leopards API at all (e.g. a COD account without API access). Tracking numbers are typed in
//       by hand, statuses are moved by hand, and customers get the tracking number only (no link).
const KEY = 'leopards.api'
const CACHE_MS = 15_000
let cache: { at: number; on: boolean } | null = null

export async function leopardsSwitchOn(): Promise<boolean> {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache.on
  const row = await prisma.appSetting.findUnique({ where: { key: KEY } }).catch(() => null)
  const on = row?.value !== 'false'
  cache = { at: Date.now(), on }
  return on
}

export async function setLeopardsSwitch(on: boolean) {
  await prisma.appSetting.upsert({ where: { key: KEY }, create: { key: KEY, value: String(on) }, update: { value: String(on) } })
  cache = { at: Date.now(), on }
}

// Keys are set on the server AND the switch is on
export const leopardsApiOn = async () => leopardsEnabled() && (await leopardsSwitchOn())

export const LEOPARDS_OFF_MESSAGE = 'Leopards API is switched off (Settings → Leopards).'
