import { NextRequest, NextResponse } from 'next/server'
import { uploadOrderFile, cloudinaryConfigured, MAX_ORDER_PHOTOS } from '@/lib/cloudinary'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

// Copy pictures from another site (e.g. the product images of a website order) into our order photos
// storage. Returns them like browser uploads; they are saved on the order only when the order is saved.
export async function POST(request: NextRequest) {
  if (!cloudinaryConfigured()) return NextResponse.json({ error: 'Cloudinary is not set up' }, { status: 400 })
  const body = await request.json().catch(() => ({}))
  const urls: string[] = Array.from(
    new Set((Array.isArray(body.urls) ? body.urls : []).map((u: unknown) => String(u || '').trim()).filter((u: string) => /^https:\/\//i.test(u)))
  ).slice(0, MAX_ORDER_PHOTOS) as string[]
  const photos = []
  const errors: string[] = []
  for (const url of urls) {
    try {
      const up = await uploadOrderFile(url)
      if (up) photos.push(up)
    } catch (e: any) {
      errors.push(e?.message || 'upload failed')
    }
  }
  return NextResponse.json({ photos, errors })
}
