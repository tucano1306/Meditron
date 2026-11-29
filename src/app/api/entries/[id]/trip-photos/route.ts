import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { validateSession } from '@/lib/auth-utils'
import { countHits, recordHit } from '@/lib/rate-limit'
import { intInRange } from '@/lib/input'
import {
  detectImageType,
  MAX_TRIP_PHOTO_BYTES,
  MAX_TRIP_PHOTO_BYTES_PER_USER,
  MAX_TRIP_PHOTOS,
  MAX_TRIP_UPLOADS_PER_HOUR,
} from '@/lib/trip-photos'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

type Context = { params: Promise<{ id: string }> }

const photoSelect = { id: true, mimeType: true, size: true, width: true, height: true, createdAt: true } as const

function bad(error: string, status = 400) {
  return NextResponse.json({ success: false, error }, { status })
}

// GET - Capturas del GPS de un trabajo (solo los datos, sin la imagen)
export async function GET(_request: NextRequest, context: Context) {
  try {
    const authResult = await validateSession()
    if (!authResult.success) return authResult.response
    const userId = authResult.user.id
    const { id } = await context.params

    const entry = await prisma.timeEntry.findFirst({ where: { id, userId }, select: { id: true } })
    if (!entry) return bad('Trabajo no encontrado', 404)

    const photos = await prisma.tripPhoto.findMany({
      where: { entryId: id, userId },
      select: photoSelect,
      orderBy: { createdAt: 'asc' },
    })
    return NextResponse.json({ success: true, data: photos })
  } catch (error) {
    console.error('Error listing trip photos:', error)
    return bad('Error al cargar las capturas', 500)
  }
}

// POST - Subir una captura del GPS (multipart: file, width, height)
export async function POST(request: NextRequest, context: Context) {
  try {
    const authResult = await validateSession()
    if (!authResult.success) return authResult.response
    const userId = authResult.user.id
    const { id } = await context.params

    const entry = await prisma.timeEntry.findFirst({ where: { id, userId }, select: { id: true } })
    if (!entry) return bad('Trabajo no encontrado', 404)

    const limitKey = `trip-photo:${userId}`
    if (await countHits(limitKey, 3600 * 1000) >= MAX_TRIP_UPLOADS_PER_HOUR) {
      return bad('Subiste muchas capturas seguidas. Intenta más tarde.', 429)
    }

    let form: FormData
    try {
      form = await request.formData()
    } catch {
      return bad('No llegó la imagen')
    }
    const file = form.get('file')
    if (!(file instanceof Blob)) return bad('No llegó la imagen')
    if (file.size === 0) return bad('La imagen está vacía')
    if (file.size > MAX_TRIP_PHOTO_BYTES) return bad('La imagen es muy grande (máx. 3 MB)', 413)

    const bytes = new Uint8Array(await file.arrayBuffer())
    const mimeType = detectImageType(bytes)
    if (!mimeType) return bad('Solo se aceptan imágenes JPG, PNG o WebP')

    // Medidas que calculó el navegador (solo para mostrarla): opcionales
    const width = intInRange(form.get('width'), 1, 20000)
    const height = intInRange(form.get('height'), 1, 20000)

    const used = await prisma.tripPhoto.aggregate({ where: { userId }, _sum: { size: true } })
    if ((used._sum.size ?? 0) + bytes.length > MAX_TRIP_PHOTO_BYTES_PER_USER) {
      return bad('Llegaste al espacio máximo de capturas. Borra algunas antiguas.', 413)
    }

    await recordHit(limitKey)

    const result = await prisma.$transaction(async tx => {
      const count = await tx.tripPhoto.count({ where: { entryId: id } })
      if (count >= MAX_TRIP_PHOTOS) return null
      const photo = await tx.tripPhoto.create({
        data: { entryId: id, userId, mimeType, data: Buffer.from(bytes), size: bytes.length, width, height },
        select: photoSelect,
      })
      await tx.timeEntry.update({ where: { id }, data: { tripPhotoCount: count + 1 } })
      return photo
    })
    if (!result) return bad(`Máximo ${MAX_TRIP_PHOTOS} capturas por trabajo`)

    return NextResponse.json({ success: true, data: result })
  } catch (error) {
    console.error('Error uploading trip photo:', error)
    return bad('No se pudo subir la captura', 500)
  }
}
