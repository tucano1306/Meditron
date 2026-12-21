'use client'

import type { ReportSheet } from '@/lib/payroll-report'
import type { ReportPhotoIds } from '@/lib/report-photos'
import { sendImages, sendJson, type ApiResult } from '../fare/shared'
import { loadDraft } from './report-draft'

// Las fotos de las hojas del reporte que se quedan con cada trabajo guardado:
// se ven en su revisión (SavedReviewSheet) y van en el correo que pide que lo
// revisen. Se suben solas al guardar el reporte y también se pueden poner o
// quitar a mano.

/** Hojas con letra pequeña: más grandes que las demás fotos */
export const SHEET_PHOTO_SIDE = 2400

const URL = '/api/payroll-report/photos'
/** Tope de trabajos por consulta */
const MAX_JOBS = 100

export const sheetPhotoSrc = (photoId: string) => `${URL}/${photoId}`

/** Las hojas donde sale ese trabajo: la del detalle, o la de la tabla de la semana si es la única */
export function sheetsOf(conf: string, files: readonly File[], sheetOf: (file: File, index: number) => ReportSheet | null): File[] {
  const found = files.flatMap((file, i) => {
    const trip = sheetOf(file, i)?.trips.find(candidate => candidate.conf === conf)
    return trip ? [{ file, summary: trip.summary }] : []
  })
  const detailed = found.filter(({ summary }) => !summary)
  return (detailed.length > 0 ? detailed : found).map(({ file }) => file)
}

export function uploadSheet(file: File, jobIds: readonly string[]): Promise<ApiResult<ReportPhotoIds>> {
  return sendImages<ReportPhotoIds>(URL, 'image', [file], { jobIds: jobIds.join(',') }, SHEET_PHOTO_SIDE)
}

export function removeSheet(photoId: string): Promise<ApiResult<unknown>> {
  return sendJson(sheetPhotoSrc(photoId), 'DELETE')
}

/** Lo que se está subiendo: el correo espera a que termine para mostrar las fotos */
let uploading: Promise<unknown> = Promise.resolve()

/** Sube las hojas de estos trabajos, cada hoja una sola vez aunque traiga varios */
export function keepSheets(jobs: readonly { id: string; sheets: readonly File[] }[]): Promise<unknown> {
  const bySheet = new Map<File, string[]>()
  for (const { id, sheets } of jobs) for (const file of sheets) bySheet.set(file, [...(bySheet.get(file) ?? []), id])
  const uploads = [...bySheet].map(([file, ids]) => uploadSheet(file, ids))
  uploading = Promise.allSettled([uploading, ...uploads])
  return uploading
}

async function photoIds(jobIds: readonly string[]): Promise<ApiResult<ReportPhotoIds>> {
  return sendJson<ReportPhotoIds>(`${URL}?jobIds=${jobIds.slice(0, MAX_JOBS).map(encodeURIComponent).join(',')}`, 'GET')
}

/**
 * Las fotos de cada trabajo. A los que no tienen se les pone la de la revisión
 * que sigue guardada en el teléfono, si su hoja está ahí.
 */
export async function loadSheetPhotos(userId: string | null, jobs: readonly { id: string; jobNumber: string | null }[]): Promise<ApiResult<ReportPhotoIds>> {
  await uploading
  const ids = jobs.map(job => job.id)
  const stored = await photoIds(ids)
  if (!stored.ok || !userId) return stored
  const without = jobs.filter(job => job.jobNumber && (stored.data[job.id] ?? []).length === 0)
  const draft = without.length > 0 ? await loadDraft(userId) : null
  if (!draft) return stored
  const found = without
    .map(job => ({ id: job.id, sheets: sheetsOf(job.jobNumber?.replace(/^#/, '') ?? '', draft.files, (_, i) => draft.sheets[i] ?? null) }))
    .filter(({ sheets }) => sheets.length > 0)
  if (found.length === 0) return stored
  await keepSheets(found)
  return photoIds(ids)
}

/** Las hojas guardadas con los trabajos, como fotos para leerlas otra vez (las que no se pudieron bajar se dejan) */
export async function loadSavedSheets(photoIds: readonly string[]): Promise<File[]> {
  const files = await Promise.all(photoIds.map(async (id, i) => {
    try {
      const response = await fetch(sheetPhotoSrc(id))
      if (!response.ok) return null
      const blob = await response.blob()
      const type = blob.type || 'image/jpeg'
      return new File([blob], `hoja-guardada-${i + 1}.${type.split('/')[1] ?? 'jpg'}`, { type })
    } catch {
      return null
    }
  }))
  return files.filter((file): file is File => file !== null)
}

export interface LostReviews {
  jobs: { id: string; jobNumber: string | null; date: string }[]
  photos: string[]
}

/** Los trabajos de la compañía con su hoja guardada y sin lo que pagaron, con sus hojas */
export function loadLostReviews(companyId: string): Promise<ApiResult<LostReviews>> {
  return sendJson<LostReviews>(`${URL}?lostOf=${encodeURIComponent(companyId)}`, 'GET')
}

/** Las hojas guardadas con un trabajo (vacío si no tiene; null si no se pudo saber) */
export async function jobSheetIds(jobId: string): Promise<string[] | null> {
  const result = await photoIds([jobId])
  return result.ok ? result.data[jobId] ?? [] : null
}
