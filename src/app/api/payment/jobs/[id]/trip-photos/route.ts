import { NextRequest, NextResponse } from 'next/server'
import { validateSession } from '@/lib/auth-utils'
import { listTripPhotos, uploadTripPhoto } from '@/lib/trip-photos-server'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

type Context = { params: Promise<{ id: string }> }

// GET - Capturas del GPS de un trabajo Por Pago (solo los datos, sin la imagen)
export async function GET(_request: NextRequest, context: Context) {
  try {
    const authResult = await validateSession()
    if (!authResult.success) return authResult.response
    const { id } = await context.params
    return await listTripPhotos({ kind: 'payment', id, userId: authResult.user.id })
  } catch (error) {
    console.error('Error listing payment trip photos:', error)
    return NextResponse.json({ success: false, error: 'Error al cargar las capturas' }, { status: 500 })
  }
}

// POST - Subir una captura del GPS (multipart: file, width, height)
export async function POST(request: NextRequest, context: Context) {
  try {
    const authResult = await validateSession()
    if (!authResult.success) return authResult.response
    const { id } = await context.params
    return await uploadTripPhoto(request, { kind: 'payment', id, userId: authResult.user.id })
  } catch (error) {
    console.error('Error uploading payment trip photo:', error)
    return NextResponse.json({ success: false, error: 'No se pudo subir la captura' }, { status: 500 })
  }
}
