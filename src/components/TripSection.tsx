'use client'

// Ruta del viaje de un trabajo, como el recibo de Uber: recogida (A) →
// destino (B), millas y tiempo, más las capturas del GPS con el recorrido.
// Las capturas se guardan al momento (no esperan al botón Guardar); la ruta
// escrita se guarda junto con el resto del trabajo.

import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Route, ImagePlus, Loader2, X, Download, Trash2, ExternalLink, Clock } from 'lucide-react'
import { formatMiles, formatTripMinutes } from '@/lib/display'
import { MAX_TRIP_PHOTOS, tripPhotoUrl, type TripPhotoInfo } from '@/lib/trip-photos'

export interface TripValues {
  from: string
  to: string
  miles: string
  minutes: string
}

export interface TripEntry {
  id: string
  tripFrom?: string | null
  tripTo?: string | null
  tripMiles?: number | null
  tripMinutes?: number | null
  tripPhotoCount?: number | null
}

export function tripValuesOf(entry: TripEntry): TripValues {
  return {
    from: entry.tripFrom ?? '',
    to: entry.tripTo ?? '',
    miles: entry.tripMiles == null ? '' : String(entry.tripMiles),
    minutes: entry.tripMinutes == null ? '' : String(entry.tripMinutes),
  }
}

/** ¿El trabajo ya tiene algo de la ruta? (se muestra aunque la compañía ya no la pida) */
export function hasTripData(entry: TripEntry): boolean {
  return Boolean(entry.tripFrom || entry.tripTo || entry.tripMiles != null || entry.tripMinutes != null || (entry.tripPhotoCount ?? 0) > 0)
}

/** Lo que se manda al guardar el trabajo ('' = borrarlo) */
export function tripPayload(values: TripValues) {
  return {
    tripFrom: values.from.trim() || null,
    tripTo: values.to.trim() || null,
    tripMiles: values.miles.trim() || null,
    tripMinutes: values.minutes.trim() || null,
  }
}

// ── Compresión de la captura ──────────────────────────────────────────────────

/** Lado mayor de la imagen guardada: el texto del GPS se sigue leyendo bien */
const MAX_SIDE = 1800
const JPEG_QUALITY = 0.8

async function loadImage(file: File): Promise<{ source: CanvasImageSource; width: number; height: number; release: () => void }> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file)
      return { source: bitmap, width: bitmap.width, height: bitmap.height, release: () => bitmap.close() }
    } catch { /* se intenta con <img> */ }
  }
  const url = URL.createObjectURL(file)
  const img = new Image()
  img.src = url
  try {
    await img.decode()
  } catch {
    URL.revokeObjectURL(url)
    throw new Error('No se pudo leer la imagen. Usa una captura de pantalla (JPG o PNG).')
  }
  return { source: img, width: img.naturalWidth, height: img.naturalHeight, release: () => URL.revokeObjectURL(url) }
}

/** Reduce la captura a JPEG (máx. MAX_SIDE px) para que suba rápido y ocupe poco */
async function compressImage(file: File): Promise<{ blob: Blob; width: number; height: number }> {
  const image = await loadImage(file)
  try {
    const scale = Math.min(1, MAX_SIDE / Math.max(image.width, image.height))
    const width = Math.max(1, Math.round(image.width * scale))
    const height = Math.max(1, Math.round(image.height * scale))
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('No se pudo procesar la imagen')
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, width, height)
    ctx.drawImage(image.source, 0, 0, width, height)
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', JPEG_QUALITY))
    if (!blob) throw new Error('No se pudo procesar la imagen')
    // Si la original ya era más liviana y del mismo tamaño, se sube tal cual
    const keepOriginal = scale === 1 && file.size <= blob.size && ['image/jpeg', 'image/webp'].includes(file.type)
    return { blob: keepOriginal ? file : blob, width, height }
  } finally {
    image.release()
  }
}

// ── Visor a pantalla completa ─────────────────────────────────────────────────

interface ViewerProps {
  readonly photo: TripPhotoInfo
  readonly index: number
  readonly total: number
  readonly onClose: () => void
  readonly onDelete: (photo: TripPhotoInfo) => Promise<boolean>
}

function PhotoViewer({ photo, index, total, onClose, onDelete }: ViewerProps) {
  const [confirming, setConfirming] = useState(false)
  const [deleting, setDeleting] = useState(false)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    globalThis.addEventListener('keydown', onKey)
    return () => globalThis.removeEventListener('keydown', onKey)
  }, [onClose])

  const remove = async () => {
    setDeleting(true)
    const ok = await onDelete(photo)
    setDeleting(false)
    if (ok) onClose()
  }

  return createPortal(
    <div role="dialog" aria-modal="true" aria-label="Captura del GPS" className="fixed inset-0 z-[10000] flex flex-col bg-black/95">
      <div className="flex items-center justify-between gap-2 px-3 py-2 text-white" style={{ paddingTop: 'max(0.5rem, env(safe-area-inset-top))' }}>
        <span className="text-[13px] font-semibold">Captura {index + 1} de {total}</span>
        <button type="button" onClick={onClose} aria-label="Cerrar captura" className="rounded-xl bg-white/10 p-2 hover:bg-white/20">
          <X className="h-5 w-5" />
        </button>
      </div>
      <button type="button" onClick={onClose} aria-label="Cerrar captura" className="flex min-h-0 flex-1 items-center justify-center px-2">
        {/* eslint-disable-next-line @next/next/no-img-element -- la imagen sale de la API con sesión */}
        <img src={tripPhotoUrl(photo.id)} alt={`Captura del GPS ${index + 1}`} className="max-h-full max-w-full rounded-lg object-contain" />
      </button>
      <div className="flex items-center justify-center gap-2 px-3 py-3" style={{ paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom))' }}>
        <a
          href={tripPhotoUrl(photo.id)}
          download
          className="inline-flex items-center gap-1.5 rounded-xl bg-white/10 px-4 py-2.5 text-[13px] font-semibold text-white hover:bg-white/20"
        >
          <Download className="h-4 w-4" /> Descargar
        </a>
        {confirming ? (
          <>
            <button type="button" onClick={remove} disabled={deleting} className="inline-flex items-center gap-1.5 rounded-xl bg-red-600 px-4 py-2.5 text-[13px] font-semibold text-white disabled:opacity-60">
              {deleting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
              {deleting ? 'Borrando...' : 'Sí, borrar'}
            </button>
            <button type="button" onClick={() => setConfirming(false)} disabled={deleting} className="rounded-xl bg-white/10 px-4 py-2.5 text-[13px] font-semibold text-white">
              No
            </button>
          </>
        ) : (
          <button type="button" onClick={() => setConfirming(true)} className="inline-flex items-center gap-1.5 rounded-xl bg-white/10 px-4 py-2.5 text-[13px] font-semibold text-red-300 hover:bg-white/20">
            <Trash2 className="h-4 w-4" /> Borrar
          </button>
        )}
      </div>
    </div>,
    document.body
  )
}

// ── Capturas ──────────────────────────────────────────────────────────────────

function TripPhotos({ entryId, onChanged }: { readonly entryId: string; readonly onChanged: () => void }) {
  const [photos, setPhotos] = useState<TripPhotoInfo[] | null>(null)
  const [uploading, setUploading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [viewing, setViewing] = useState<number | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    let cancelled = false
    fetch(`/api/entries/${encodeURIComponent(entryId)}/trip-photos`)
      .then(res => res.json())
      .then(data => { if (!cancelled) setPhotos(data.success ? data.data : []) })
      .catch(() => { if (!cancelled) { setPhotos([]); setError('No se pudieron cargar las capturas') } })
    return () => { cancelled = true }
  }, [entryId])

  const upload = async (file: File) => {
    setUploading(true)
    setError(null)
    try {
      if (!file.type.startsWith('image/')) throw new Error('Elige una imagen (captura de pantalla)')
      const { blob, width, height } = await compressImage(file)
      const form = new FormData()
      form.append('file', blob, 'ruta.jpg')
      form.append('width', String(width))
      form.append('height', String(height))
      const res = await fetch(`/api/entries/${encodeURIComponent(entryId)}/trip-photos`, { method: 'POST', body: form })
      const data = await res.json().catch(() => null)
      if (!data?.success) throw new Error(data?.error || 'No se pudo subir la captura')
      setPhotos(list => [...(list ?? []), data.data as TripPhotoInfo])
      onChanged()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo subir la captura')
    } finally {
      setUploading(false)
    }
  }

  const remove = async (photo: TripPhotoInfo): Promise<boolean> => {
    setError(null)
    try {
      const res = await fetch(tripPhotoUrl(photo.id), { method: 'DELETE' })
      const data = await res.json().catch(() => null)
      if (!data?.success) throw new Error(data?.error || 'No se pudo borrar la captura')
      setPhotos(list => (list ?? []).filter(p => p.id !== photo.id))
      onChanged()
      return true
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo borrar la captura')
      return false
    }
  }

  const list = photos ?? []
  const canAdd = photos !== null && list.length < MAX_TRIP_PHOTOS

  return (
    <div className="border-t border-gray-100 px-3 py-2.5">
      <div className="mb-2 flex items-center justify-between">
        <span className="text-[10px] uppercase tracking-wide text-gray-400">Captura del GPS</span>
        <span className="text-[10px] text-gray-400">{list.length}/{MAX_TRIP_PHOTOS}</span>
      </div>
      <div className="flex flex-wrap gap-2">
        {photos === null && (
          <div className="flex h-28 w-20 items-center justify-center rounded-lg border border-gray-200 bg-white">
            <Loader2 className="h-4 w-4 animate-spin text-gray-400" />
          </div>
        )}
        {list.map((photo, i) => (
          <button
            key={photo.id}
            type="button"
            onClick={() => setViewing(i)}
            aria-label={`Ver captura ${i + 1}`}
            className="h-28 w-20 overflow-hidden rounded-lg border border-black bg-white shadow-sm touch-manipulation active:scale-95"
          >
            {/* eslint-disable-next-line @next/next/no-img-element -- la imagen sale de la API con sesión */}
            <img src={tripPhotoUrl(photo.id)} alt={`Captura del GPS ${i + 1}`} loading="lazy" className="h-full w-full object-cover object-top" />
          </button>
        ))}
        {canAdd && (
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            disabled={uploading}
            className="flex h-28 w-20 flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-gray-400 bg-white text-gray-600 hover:bg-gray-50 touch-manipulation disabled:opacity-60"
          >
            {uploading ? <Loader2 className="h-5 w-5 animate-spin" /> : <ImagePlus className="h-5 w-5" />}
            <span className="px-1 text-center text-[10px] font-semibold leading-tight">{uploading ? 'Subiendo...' : 'Agregar captura'}</span>
          </button>
        )}
      </div>
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={e => {
          const file = e.target.files?.[0]
          e.target.value = ''
          if (file) void upload(file)
        }}
      />
      {list.length === 0 && photos !== null && !uploading && (
        <p className="mt-2 text-[11px] text-gray-400">Sube la captura de pantalla del GPS con la ruta, las millas y el tiempo. Se guarda al instante.</p>
      )}
      {error && <p className="mt-2 text-xs text-red-600">{error}</p>}
      {viewing !== null && list[viewing] && (
        <PhotoViewer photo={list[viewing]} index={viewing} total={list.length} onClose={() => setViewing(null)} onDelete={remove} />
      )}
    </div>
  )
}

// ── Sección ───────────────────────────────────────────────────────────────────

/** Enlace a Google Maps con la ruta de A a B (lo abre la persona, no la app) */
function mapsUrl(from: string, to: string): string {
  const params = new URLSearchParams({ api: '1', origin: from, destination: to, travelmode: 'driving' })
  return `https://www.google.com/maps/dir/?${params.toString()}`
}

interface TripSectionProps {
  readonly entry: TripEntry
  readonly editing: boolean
  readonly values: TripValues
  readonly onChange: (values: TripValues) => void
  /** Se subió o borró una captura: refrescar el trabajo */
  readonly onPhotosChanged: () => void
}

export function TripSection({ entry, editing, values, onChange, onPhotosChanged }: TripSectionProps) {
  const sc = 'mt-0.5 w-full px-3 py-2 text-sm border border-gray-200 rounded-lg bg-white focus:outline-none focus:ring-1 focus:ring-gray-900'
  const set = (patch: Partial<TripValues>) => onChange({ ...values, ...patch })
  const minutesNumber = Number(values.minutes)
  const minutesHint = values.minutes.trim() && Number.isInteger(minutesNumber) && minutesNumber >= 60 ? formatTripMinutes(minutesNumber) : null

  const from = entry.tripFrom ?? ''
  const to = entry.tripTo ?? ''
  const hasStats = entry.tripMiles != null || entry.tripMinutes != null

  return (
    <div className="rounded-xl border border-gray-100 bg-gray-50 overflow-hidden">
      <div className="flex items-center gap-2 px-3 py-2 border-b border-gray-100 bg-white">
        <Route className="h-3.5 w-3.5 text-gray-400" />
        <span className="text-xs font-semibold text-gray-600 uppercase tracking-wide">Viaje</span>
      </div>

      {editing ? (
        <div className="p-3 space-y-2">
          <div>
            <label htmlFor="edit-trip-from" className="text-[11px] text-gray-500">Recogida (A)</label>
            <input id="edit-trip-from" type="text" value={values.from} maxLength={200} onChange={e => set({ from: e.target.value })} placeholder="Ej: 1234 NW 7th St, Miami" autoComplete="off" className={sc} style={{ fontSize: '16px' }} />
          </div>
          <div>
            <label htmlFor="edit-trip-to" className="text-[11px] text-gray-500">Destino (B)</label>
            <input id="edit-trip-to" type="text" value={values.to} maxLength={200} onChange={e => set({ to: e.target.value })} placeholder="Ej: Miami International Airport" autoComplete="off" className={sc} style={{ fontSize: '16px' }} />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label htmlFor="edit-trip-miles" className="text-[11px] text-gray-500">Distancia (millas)</label>
              <input id="edit-trip-miles" type="text" inputMode="decimal" value={values.miles} onChange={e => set({ miles: e.target.value })} placeholder="12.4" className={sc} style={{ fontSize: '16px' }} />
            </div>
            <div>
              <label htmlFor="edit-trip-minutes" className="text-[11px] text-gray-500">Tiempo (minutos)</label>
              <input id="edit-trip-minutes" type="text" inputMode="numeric" value={values.minutes} onChange={e => set({ minutes: e.target.value.replaceAll(/\D/g, '') })} placeholder="28" className={sc} style={{ fontSize: '16px' }} />
              {minutesHint && <div className="mt-0.5 text-[10px] text-gray-400">= {minutesHint}</div>}
            </div>
          </div>
        </div>
      ) : (
        <div className="px-3 py-2.5">
          {from || to ? (
            <ol className="relative space-y-3" aria-label="Ruta del viaje">
              <span aria-hidden className="absolute left-[5px] top-[14px] bottom-[14px] w-px bg-gray-300" />
              <li className="relative flex gap-3">
                <span aria-hidden className="mt-1 h-[11px] w-[11px] flex-shrink-0 rounded-full border-[3px] border-gray-900 bg-white" />
                <div className="min-w-0">
                  <div className="text-[10px] uppercase tracking-wide text-gray-400">Recogida</div>
                  <div className="text-sm font-semibold text-gray-900 break-words">{from || '—'}</div>
                </div>
              </li>
              <li className="relative flex gap-3">
                <span aria-hidden className="mt-1 h-[11px] w-[11px] flex-shrink-0 bg-gray-900" />
                <div className="min-w-0">
                  <div className="text-[10px] uppercase tracking-wide text-gray-400">Destino</div>
                  <div className="text-sm font-semibold text-gray-900 break-words">{to || '—'}</div>
                </div>
              </li>
            </ol>
          ) : (
            !hasStats && <span className="text-xs text-gray-400 italic">Sin ruta anotada · toca Editar para poner la recogida y el destino</span>
          )}

          {hasStats && (
            <div className={`grid grid-cols-2 gap-2 ${from || to ? 'mt-3' : ''}`}>
              <div className="rounded-lg bg-white px-2.5 py-1.5 border border-gray-100">
                <div className="text-[10px] uppercase tracking-wide text-gray-400 flex items-center gap-1"><Route className="h-2.5 w-2.5" />Distancia</div>
                <div className="text-[15px] font-bold text-gray-900">{entry.tripMiles == null ? '—' : formatMiles(entry.tripMiles)}</div>
              </div>
              <div className="rounded-lg bg-white px-2.5 py-1.5 border border-gray-100">
                <div className="text-[10px] uppercase tracking-wide text-gray-400 flex items-center gap-1"><Clock className="h-2.5 w-2.5" />Tiempo</div>
                <div className="text-[15px] font-bold text-gray-900">{entry.tripMinutes == null ? '—' : formatTripMinutes(entry.tripMinutes)}</div>
              </div>
            </div>
          )}

          {from && to && (
            <a
              href={mapsUrl(from, to)}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-2.5 inline-flex items-center gap-1 text-[12px] font-semibold text-gray-700 underline underline-offset-2"
            >
              <ExternalLink className="h-3 w-3" /> Ver ruta en Google Maps
            </a>
          )}
        </div>
      )}

      <TripPhotos entryId={entry.id} onChanged={onPhotosChanged} />
    </div>
  )
}
