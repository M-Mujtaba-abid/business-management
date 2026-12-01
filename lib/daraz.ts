import crypto from 'crypto'
import prisma from '@/lib/prisma'

// Daraz Open Platform (Lazada-style API) for the "Fancy Store Sync" app.
//  - App key / secret come from env (DARAZ_APP_KEY, DARAZ_APP_SECRET).
//  - The seller's access / refresh token changes at runtime, so it is kept in the database (AppSetting "daraz.token").
// Every call is signed: HMAC-SHA256 over  apiPath + k1v1k2v2…  (all params sorted by name), hex upper-case.

const APP_KEY = process.env.DARAZ_APP_KEY || ''
const APP_SECRET = process.env.DARAZ_APP_SECRET || ''
export const DARAZ_API = 'https://api.daraz.pk/rest'
export const DARAZ_AUTHORIZE = 'https://api.daraz.pk/oauth/authorize'
const TOKEN_KEY = 'daraz.token'

export const darazEnabled = () => APP_KEY.length > 0 && APP_SECRET.length > 0
export const darazAppKey = () => APP_KEY

export class DarazError extends Error {
  code: string
  constructor(code: string, message: string) {
    super(message)
    this.code = code
  }
}

export interface DarazToken {
  accessToken: string
  refreshToken: string
  expiresAt: string // ISO
  refreshExpiresAt: string // ISO
  account: string | null // seller login (email)
  sellerId: string | null
  shortCode: string | null
  connectedAt: string
}

// apiPath + sorted key/value pairs → HMAC-SHA256 with the app secret, upper-case hex
export function darazSign(apiPath: string, params: Record<string, string>, secret = APP_SECRET): string {
  const text =
    apiPath +
    Object.keys(params)
      .filter((k) => k !== 'sign')
      .sort()
      .map((k) => `${k}${params[k]}`)
      .join('')
  return crypto.createHmac('sha256', secret).update(text, 'utf8').digest('hex').toUpperCase()
}

const asText = (v: unknown) => (v == null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v))

// One API call (params in the query string). Throws DarazError on a Daraz error code.
export async function darazCall<T = any>(
  apiPath: string,
  params: Record<string, unknown> = {},
  opts: { token?: string | null; method?: 'GET' | 'POST' } = {}
): Promise<T> {
  if (!darazEnabled()) throw new DarazError('NOT_CONFIGURED', 'Daraz is not set up (DARAZ_APP_KEY / DARAZ_APP_SECRET missing).')
  const all: Record<string, string> = {
    app_key: APP_KEY,
    timestamp: String(Date.now()),
    sign_method: 'sha256',
  }
  if (opts.token) all.access_token = opts.token
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') all[k] = asText(v)
  all.sign = darazSign(apiPath, all)

  // Daraz checks the signature against the query string, so params go there for POST too
  // (a form body gave "IncompleteSignature" in testing)
  const method = opts.method || 'GET'
  const res = await fetch(`${DARAZ_API}${apiPath}?${new URLSearchParams(all)}`, { method, cache: 'no-store' })
  const text = await res.text()
  let json: any
  try {
    json = JSON.parse(text)
  } catch {
    throw new DarazError(`HTTP_${res.status}`, `Daraz answered with something that is not JSON (HTTP ${res.status}).`)
  }
  // Success is code "0"; anything else is an error (e.g. IllegalAccessToken, InvalidSignature)
  if (json.code !== undefined && String(json.code) !== '0') {
    throw new DarazError(String(json.code), json.message || `Daraz error ${json.code}`)
  }
  return json as T
}

// ── token storage ──
export async function loadToken(): Promise<DarazToken | null> {
  const row = await prisma.appSetting.findUnique({ where: { key: TOKEN_KEY } }).catch(() => null)
  if (!row) return null
  try {
    return JSON.parse(row.value) as DarazToken
  } catch {
    return null
  }
}

async function saveToken(t: DarazToken) {
  const value = JSON.stringify(t)
  await prisma.appSetting.upsert({ where: { key: TOKEN_KEY }, update: { value }, create: { key: TOKEN_KEY, value } })
}

export async function clearToken() {
  await prisma.appSetting.delete({ where: { key: TOKEN_KEY } }).catch(() => null)
}

function tokenFrom(json: any, previous?: DarazToken | null): DarazToken {
  const now = Date.now()
  const info = Array.isArray(json.country_user_info) ? json.country_user_info.find((c: any) => c.country === 'pk') || json.country_user_info[0] : null
  return {
    accessToken: json.access_token,
    refreshToken: json.refresh_token,
    expiresAt: new Date(now + Number(json.expires_in || 0) * 1000).toISOString(),
    refreshExpiresAt: new Date(now + Number(json.refresh_expires_in || 0) * 1000).toISOString(),
    account: json.account || previous?.account || null,
    sellerId: info?.seller_id ? String(info.seller_id) : previous?.sellerId || null,
    shortCode: info?.short_code || previous?.shortCode || null,
    connectedAt: previous?.connectedAt || new Date(now).toISOString(),
  }
}

// After the seller approves the app, Daraz sends a one-time code to our callback → swap it for a token
export async function createToken(code: string): Promise<DarazToken> {
  const json = await darazCall('/auth/token/create', { code }, { method: 'POST' })
  if (!json.access_token) throw new DarazError('NO_TOKEN', 'Daraz did not return an access token.')
  const t = tokenFrom(json)
  await saveToken(t)
  return t
}

async function refreshToken(t: DarazToken): Promise<DarazToken> {
  const json = await darazCall('/auth/token/refresh', { refresh_token: t.refreshToken }, { method: 'POST' })
  if (!json.access_token) throw new DarazError('NO_TOKEN', 'Daraz did not return a new access token.')
  const next = tokenFrom(json, t)
  await saveToken(next)
  return next
}

const DAY = 24 * 60 * 60 * 1000

// A working access token: refreshed when less than a day is left. Null = not connected (or the login ran out).
export async function accessToken(): Promise<string | null> {
  let t = await loadToken()
  if (!t) return null
  if (new Date(t.expiresAt).getTime() - Date.now() < DAY) {
    if (new Date(t.refreshExpiresAt).getTime() <= Date.now()) return null // must connect again
    t = await refreshToken(t)
  }
  return t.accessToken
}

// Call an API as the connected seller
export async function darazSeller<T = any>(apiPath: string, params: Record<string, unknown> = {}, method: 'GET' | 'POST' = 'GET'): Promise<T> {
  const token = await accessToken()
  if (!token) throw new DarazError('NOT_CONNECTED', 'Daraz is not connected. Open Settings → Daraz → Connect.')
  return darazCall<T>(apiPath, params, { token, method })
}

// Our callback address (must match the Callback URL in the Daraz App Console)
export function darazCallbackUrl(origin: string): string {
  const base =
    process.env.APP_URL ||
    (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : '') ||
    origin
  return `${base.replace(/\/$/, '')}/api/daraz/callback`
}
