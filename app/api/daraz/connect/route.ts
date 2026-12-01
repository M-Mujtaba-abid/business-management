import crypto from 'crypto'
import { NextRequest, NextResponse } from 'next/server'
import { DARAZ_AUTHORIZE, darazAppKey, darazCallbackUrl, darazEnabled } from '@/lib/daraz'

export const dynamic = 'force-dynamic'

const DARAZ_STATE_COOKIE = 'daraz_oauth_state'

// "Connect Daraz" → the Daraz login / approve page. Daraz then sends the seller back to /api/daraz/callback.
export async function GET(request: NextRequest) {
  if (!darazEnabled()) {
    return NextResponse.json({ error: 'DARAZ_APP_KEY / DARAZ_APP_SECRET are not set on the server.' }, { status: 503 })
  }
  // A random value that must come back unchanged, so nobody else can push their own login into our app
  const state = crypto.randomBytes(16).toString('hex')
  const url = new URL(DARAZ_AUTHORIZE)
  url.searchParams.set('response_type', 'code')
  url.searchParams.set('force_auth', 'true')
  url.searchParams.set('redirect_uri', darazCallbackUrl(request.nextUrl.origin))
  url.searchParams.set('client_id', darazAppKey())
  url.searchParams.set('state', state)

  const res = NextResponse.redirect(url.toString())
  res.cookies.set(DARAZ_STATE_COOKIE, state, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/api/daraz',
    maxAge: 10 * 60,
  })
  return res
}
