import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { validateSession } from '@/lib/auth-utils'
import { extensionOf } from '@/lib/trip-photos'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

type Context = { params: Promise<{ photoId: string }> }

const NOT_FOUND = { success: false, error: 'Foto no encontrada' }

// GET - La foto de una hoja del reporte (solo la ve su dueño)
export async function GET(_request: NextRequest, context: Context) {
  try {
    const authResult = await validateSession()
    if (!authResult.success) return authResult.response
    const { photoId } = await context.params

    const photo = await prisma.reportPhoto.findFirst({
      where: { id: photoId, userId: authResult.user.id },
      select: { data: true, mimeType: true, size: true },
    })
    if (!photo) return NextResponse.json(NOT_FOUND, { status: 404 })

    return new NextResponse(new Uint8Array(photo.data), {
      headers: {
        'Content-Type': photo.mimeType,
        'Content-Length': String(photo.size),
        'Content-Disposition': `inline; filename="reporte-${photoId}.${extensionOf(photo.mimeType)}"`,
        // Una foto guardada nunca cambia: la que la reemplaza tiene otro id
        'Cache-Control': 'private, max-age=31536000, immutable',
        'X-Content-Type-Options': 'nosniff',
      },
    })
  } catch (error) {
    console.error('Error getting report photo:', error)
    return NextResponse.json({ success: false, error: 'Error al cargar la foto' }, { status: 500 })
  }
}

// DELETE - Quita la foto del trabajo
export async function DELETE(_request: NextRequest, context: Context) {
  try {
    const authResult = await validateSession()
    if (!authResult.success) return authResult.response
    const { photoId } = await context.params
    const userId = authResult.user.id
    const photo = await prisma.reportPhoto.findFirst({ where: { id: photoId, userId }, select: { entryId: true, entry: { select: { collectedAt: true } } } })
    if (!photo) return NextResponse.json(NOT_FOUND, { status: 404 })
    // Regla de seguridad: un trabajo cobrado no se queda sin la foto que lo respalda
    if (photo.entry.collectedAt !== null && await prisma.reportPhoto.count({ where: { entryId: photo.entryId, userId } }) <= 1) {
      return NextResponse.json({ success: false, error: 'Este trabajo está cobrado con esta foto: pásalo a por cobrar antes de quitarla.' }, { status: 409 })
    }
    const { count } = await prisma.reportPhoto.deleteMany({ where: { id: photoId, userId } })
    return count > 0 ? NextResponse.json({ success: true }) : NextResponse.json(NOT_FOUND, { status: 404 })
  } catch (error) {
    console.error('Error deleting report photo:', error)
    return NextResponse.json({ success: false, error: 'No se pudo quitar la foto' }, { status: 500 })
  }
}
