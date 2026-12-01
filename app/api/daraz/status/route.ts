import { NextRequest, NextResponse } from 'next/server'
import { clearToken, darazEnabled, darazSeller, loadToken } from '@/lib/daraz'

export const dynamic = 'force-dynamic'

// Settings → Daraz card: is Daraz set up / connected, and to which shop.
// ?check=1 also makes a live call (seller info) to prove the connection works.
export async function GET(request: NextRequest) {
  const configured = darazEnabled()
  const token = configured ? await loadToken() : null
  const base = {
    configured,
    connected: !!token,
    account: token?.account || null,
    sellerId: token?.sellerId || null,
    connectedAt: token?.connectedAt || null,
    expiresAt: token?.expiresAt || null,
    refreshExpiresAt: token?.refreshExpiresAt || null,
    loginExpired: token ? new Date(token.refreshExpiresAt).getTime() <= Date.now() : false,
  }
  if (!token || request.nextUrl.searchParams.get('check') !== '1') return NextResponse.json(base)

  try {
    const json = await darazSeller('/seller/get')
    const d = json?.data || {}
    return NextResponse.json({ ...base, check: { ok: true, shop: d.name || d.name_company || null, email: d.email || null } })
  } catch (error: any) {
    return NextResponse.json({ ...base, check: { ok: false, error: error.message, code: error.code || null } })
  }
}

// Disconnect: forget the saved Daraz login
export async function DELETE() {
  await clearToken()
  return NextResponse.json({ ok: true })
}
