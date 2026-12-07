import { NextRequest, NextResponse } from 'next/server'
import { leopardsEnabled } from '@/lib/leopards'
import { leopardsSwitchOn, setLeopardsSwitch } from '@/lib/leopardsSwitch'

export const dynamic = 'force-dynamic'

// Settings → Leopards: is the API set up (keys) and switched on
export async function GET() {
  const on = await leopardsSwitchOn()
  return NextResponse.json({ configured: leopardsEnabled(), on, active: leopardsEnabled() && on })
}

export async function PUT(request: NextRequest) {
  const body = await request.json().catch(() => ({}))
  if (typeof body.on !== 'boolean') return NextResponse.json({ error: 'on (true / false) is required' }, { status: 400 })
  await setLeopardsSwitch(body.on)
  return NextResponse.json({ configured: leopardsEnabled(), on: body.on, active: leopardsEnabled() && body.on })
}
