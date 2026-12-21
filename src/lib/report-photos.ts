// La foto de la hoja del reporte de pago guardada con el trabajo: es la prueba
// de lo que pagaron y va en el correo que pide la revisión. Todo se busca
// siempre con el userId de la sesión. Solo servidor.

import { createHash } from 'node:crypto'
import { prisma } from './prisma'
import type { VisionImage } from './ai-vision'
import { MAX_TRIP_PHOTO_BYTES_PER_USER } from './trip-photos'

/** La hoja con el detalle, la de la tabla de la semana y una de repuesto */
export const MAX_REPORT_PHOTOS = 3
/** Una hoja puede traer varios trabajos */
export const MAX_JOBS_PER_SHEET = 20
export const MAX_REPORT_UPLOADS_PER_HOUR = 80

/** Las fotos de cada trabajo, sin la imagen: { [trabajo]: [foto] } */
export type ReportPhotoIds = Record<string, string[]>

export type SavePhotoResult = { ok: true; photos: ReportPhotoIds } | { ok: false; error: string; status: number }

export async function reportPhotoIds(userId: string, jobIds: readonly string[]): Promise<ReportPhotoIds> {
  const photos = await prisma.reportPhoto.findMany({
    where: { userId, entryId: { in: [...jobIds] } },
    select: { id: true, entryId: true },
    orderBy: { createdAt: 'asc' },
  })
  const byJob: ReportPhotoIds = Object.fromEntries(jobIds.map(id => [id, []]))
  for (const { id, entryId } of photos) byJob[entryId].push(id)
  return byJob
}

/** De las fotos que se pueden borrar para hacer espacio, cuántas se miran de una vez */
const MAX_FREED = 200

/**
 * Hace espacio borrando las hojas más viejas de trabajos ya cobrados y sin una
 * revisión pedida pendiente (nunca las de `keep`). Si así no alcanza, no borra
 * nada. Dice si ya hay espacio.
 */
async function freeSpace(userId: string, needed: number, keep: readonly string[]): Promise<boolean> {
  const old = await prisma.reportPhoto.findMany({
    where: { userId, entryId: { notIn: [...keep] }, entry: { collectedAt: { not: null }, NOT: { correctionPending: true, correctionResolved: false } } },
    select: { id: true, size: true },
    orderBy: { createdAt: 'asc' },
    take: MAX_FREED,
  })
  const ids: string[] = []
  let freed = 0
  for (const photo of old) {
    if (freed >= needed) break
    ids.push(photo.id)
    freed += photo.size
  }
  if (freed < needed) return false
  await prisma.reportPhoto.deleteMany({ where: { userId, id: { in: ids } } })
  return true
}

/** Guarda la hoja con cada uno de sus trabajos. Subir la misma otra vez no la repite */
export async function saveReportPhoto(userId: string, jobIds: readonly string[], image: VisionImage): Promise<SavePhotoResult> {
  const own = await prisma.timeEntry.count({ where: { userId, id: { in: [...jobIds] }, endTime: { not: null } } })
  if (own !== jobIds.length) return { ok: false, error: 'Trabajo no encontrado', status: 404 }

  const size = image.bytes.length
  const hash = createHash('sha256').update(image.bytes).digest('hex')
  const [before, used] = await Promise.all([
    prisma.reportPhoto.findMany({ where: { userId, entryId: { in: [...jobIds] } }, select: { entryId: true, hash: true } }),
    prisma.reportPhoto.aggregate({ where: { userId }, _sum: { size: true } }),
  ])
  const missing = jobIds.filter(id => !before.some(photo => photo.entryId === id && photo.hash === hash))
  if (missing.some(id => before.filter(photo => photo.entryId === id).length >= MAX_REPORT_PHOTOS)) {
    return { ok: false, error: `Máximo ${MAX_REPORT_PHOTOS} fotos de la hoja por trabajo. Quita una para poner otra.`, status: 400 }
  }
  // Si no cabe, se hace espacio con las hojas más viejas de lo que ya se cobró
  const over = (used._sum.size ?? 0) + size * missing.length - MAX_TRIP_PHOTO_BYTES_PER_USER
  if (over > 0 && !(await freeSpace(userId, over, jobIds))) {
    return { ok: false, error: 'Llegaste al espacio máximo de fotos de reportes.', status: 413 }
  }
  if (missing.length > 0) {
    await prisma.reportPhoto.createMany({
      data: missing.map(entryId => ({ entryId, userId, hash, size, mimeType: image.mimeType, data: Buffer.from(image.bytes) })),
      skipDuplicates: true,
    })
  }
  return { ok: true, photos: await reportPhotoIds(userId, jobIds) }
}
