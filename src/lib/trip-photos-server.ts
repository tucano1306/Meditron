// Servidor de las capturas del GPS: listar, subir y llevar la cuenta de las
// capturas de un trabajo Por Hora (TimeEntry) o Por Pago (PaymentEntry).

import { NextRequest, NextResponse } from 'next/server'
import type { Prisma } from '@prisma/client'
import { prisma } from './prisma'
import { countHits, recordHit } from './rate-limit'
import { intInRange } from './input'
import {
  detectImageType,
  MAX_TRIP_PHOTO_BYTES,
  MAX_TRIP_PHOTO_BYTES_PER_USER,
  MAX_TRIP_PHOTOS,
  MAX_TRIP_UPLOADS_PER_HOUR,
} from './trip-photos'
import { tripReadingEnabled } from './trip-screenshot'

/** Trabajo dueño de las capturas */
export interface TripOwner {
  kind: 'entry' | 'payment'
  id: string
  userId: string
}

const photoSelect = { id: true, mimeType: true, size: true, width: true, height: true, createdAt: true } as const

function bad(error: string, status = 400) {
  return NextResponse.json({ success: false, error }, { status })
}

function ownerWhere(owner: TripOwner): Prisma.TripPhotoWhereInput {
  return owner.kind === 'entry' ? { entryId: owner.id, userId: owner.userId } : { paymentEntryId: owner.id, userId: owner.userId }
}

/**
 * El trabajo existe y es del usuario. Vale también el trabajo en curso (la
 * captura se sube mientras se trabaja y se queda al terminarlo).
 */
async function ownerExists(owner: TripOwner): Promise<boolean> {
  const where = { id: owner.id, userId: owner.userId }
  const found = owner.kind === 'entry'
    ? await prisma.timeEntry.findFirst({ where, select: { id: true } })
    : await prisma.paymentEntry.findFirst({ where, select: { id: true } })
  return found !== null
}

/** Vuelve a contar las capturas del trabajo y guarda la cuenta */
export async function syncTripPhotoCount(tx: Prisma.TransactionClient, owner: { kind: 'entry' | 'payment'; id: string }): Promise<number> {
  if (owner.kind === 'entry') {
    const count = await tx.tripPhoto.count({ where: { entryId: owner.id } })
    await tx.timeEntry.update({ where: { id: owner.id }, data: { tripPhotoCount: count } })
    return count
  }
  const count = await tx.tripPhoto.count({ where: { paymentEntryId: owner.id } })
  await tx.paymentEntry.update({ where: { id: owner.id }, data: { tripPhotoCount: count } })
  return count
}

/** GET: las capturas de un trabajo (solo los datos, sin la imagen) */
export async function listTripPhotos(owner: TripOwner): Promise<NextResponse> {
  if (!(await ownerExists(owner))) return bad('Trabajo no encontrado', 404)
  const photos = await prisma.tripPhoto.findMany({ where: ownerWhere(owner), select: photoSelect, orderBy: { createdAt: 'asc' } })
  // canRead: la app puede leer la captura y llenar la ruta (hay clave de Claude)
  return NextResponse.json({ success: true, data: photos, canRead: tripReadingEnabled() })
}

/** POST: sube una captura (multipart: file, width, height) */
export async function uploadTripPhoto(request: NextRequest, owner: TripOwner): Promise<NextResponse> {
  if (!(await ownerExists(owner))) return bad('Trabajo no encontrado', 404)

  const limitKey = `trip-photo:${owner.userId}`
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

  const used = await prisma.tripPhoto.aggregate({ where: { userId: owner.userId }, _sum: { size: true } })
  if ((used._sum.size ?? 0) + bytes.length > MAX_TRIP_PHOTO_BYTES_PER_USER) {
    return bad('Llegaste al espacio máximo de capturas. Borra algunas antiguas.', 413)
  }

  await recordHit(limitKey)

  const parent = owner.kind === 'entry' ? { entryId: owner.id } : { paymentEntryId: owner.id }
  const result = await prisma.$transaction(async tx => {
    const count = await tx.tripPhoto.count({ where: parent })
    if (count >= MAX_TRIP_PHOTOS) return null
    const photo = await tx.tripPhoto.create({
      data: { ...parent, userId: owner.userId, mimeType, data: Buffer.from(bytes), size: bytes.length, width, height },
      select: photoSelect,
    })
    await syncTripPhotoCount(tx, owner)
    return photo
  })
  if (!result) return bad(`Máximo ${MAX_TRIP_PHOTOS} capturas por trabajo`)

  return NextResponse.json({ success: true, data: result })
}
