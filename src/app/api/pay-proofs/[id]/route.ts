import { NextRequest, NextResponse } from 'next/server'
import { validateSession } from '@/lib/auth-utils'
import { proofImage } from '@/lib/pay-proof'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

type Context = { params: Promise<{ id: string }> }

// GET - La foto que respalda un cobro (solo la de la cuenta)
export async function GET(_request: NextRequest, context: Context) {
  try {
    const authResult = await validateSession()
    if (!authResult.success) return authResult.response
    const { id } = await context.params
    const image = id.length <= 40 ? await proofImage(authResult.user.id, id) : null
    if (!image) return NextResponse.json({ success: false, error: 'Foto no encontrada' }, { status: 404 })
    return new NextResponse(new Uint8Array(image.data), {
      headers: {
        'Content-Type': image.mimeType,
        'Content-Length': String(image.size),
        // Una foto guardada nunca cambia
        'Cache-Control': 'private, max-age=31536000, immutable',
        'X-Content-Type-Options': 'nosniff',
      },
    })
  } catch (error) {
    console.error('Error getting pay proof:', error)
    return NextResponse.json({ success: false, error: 'Error al cargar la foto' }, { status: 500 })
  }
}
