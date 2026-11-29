import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { validateSession } from '@/lib/auth-utils'
import { extensionOf } from '@/lib/trip-photos'
import { syncTripPhotoCount } from '@/lib/trip-photos-server'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

type Context = { params: Promise<{ photoId: string }> }

// GET - La imagen de una captura del GPS (solo la ve su dueño)
export async function GET(_request: NextRequest, context: Context) {
  try {
    const authResult = await validateSession()
    if (!authResult.success) return authResult.response
    const { photoId } = await context.params

    const photo = await prisma.tripPhoto.findFirst({
      where: { id: photoId, userId: authResult.user.id },
      select: { data: true, mimeType: true, size: true },
    })
    if (!photo) return NextResponse.json({ success: false, error: 'Captura no encontrada' }, { status: 404 })

    return new NextResponse(new Uint8Array(photo.data), {
      headers: {
        'Content-Type': photo.mimeType,
        'Content-Length': String(photo.size),
        'Content-Disposition': `inline; filename="ruta-${photoId}.${extensionOf(photo.mimeType)}"`,
        // Una captura nunca cambia (al reemplazarla se crea otra con otro id)
        'Cache-Control': 'private, max-age=31536000, immutable',
        'X-Content-Type-Options': 'nosniff',
      },
    })
  } catch (error) {
    console.error('Error getting trip photo:', error)
    return NextResponse.json({ success: false, error: 'Error al cargar la captura' }, { status: 500 })
  }
}

// DELETE - Borrar una captura del GPS
export async function DELETE(_request: NextRequest, context: Context) {
  try {
    const authResult = await validateSession()
    if (!authResult.success) return authResult.response
    const userId = authResult.user.id
    const { photoId } = await context.params

    const photo = await prisma.tripPhoto.findFirst({ where: { id: photoId, userId }, select: { entryId: true, paymentEntryId: true } })
    if (!photo) return NextResponse.json({ success: false, error: 'Captura no encontrada' }, { status: 404 })

    await prisma.$transaction(async tx => {
      await tx.tripPhoto.deleteMany({ where: { id: photoId, userId } })
      if (photo.entryId) await syncTripPhotoCount(tx, { kind: 'entry', id: photo.entryId })
      if (photo.paymentEntryId) await syncTripPhotoCount(tx, { kind: 'payment', id: photo.paymentEntryId })
    })

    return NextResponse.json({ success: true })
  } catch (error) {
    console.error('Error deleting trip photo:', error)
    return NextResponse.json({ success: false, error: 'No se pudo borrar la captura' }, { status: 500 })
  }
}
