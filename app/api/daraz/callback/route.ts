import { NextRequest, NextResponse } from 'next/server'
import { createToken } from '@/lib/daraz'

export const dynamic = 'force-dynamic'

const STATE_COOKIE = 'daraz_oauth_state'

// Daraz sends the seller back here after "Approve" with ?code=…&state=…
// Private like every page: the login cookie (SameSite=Lax) comes along on this redirect.
export async function GET(request: NextRequest) {
  const back = (result: string, message?: string) => {
    const url = new URL('/', request.nextUrl.origin)
    url.searchParams.set('tab', 'settings')
    url.searchParams.set('daraz', result)
    if (message) url.searchParams.set('darazMsg', message.slice(0, 200))
    const res = NextResponse.redirect(url)
    res.cookies.delete({ name: STATE_COOKIE, path: '/api/daraz' })
    return res
  }

  const code = request.nextUrl.searchParams.get('code')
  const state = request.nextUrl.searchParams.get('state')
  const expected = request.cookies.get(STATE_COOKIE)?.value
  if (!code) return back('error', 'Daraz did not send a login code.')
  // state is checked when we started the login from our own Connect button
  if (expected && state !== expected) return back('error', 'The Daraz login did not match. Press Connect again.')

  try {
    await createToken(code)
    return back('connected')
  } catch (error: any) {
    return back('error', error.message || 'Could not connect Daraz.')
  }
}
