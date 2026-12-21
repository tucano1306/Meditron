'use client'

import { useState } from 'react'
import { CircleAlert, Loader2, X } from 'lucide-react'
import { PhotoPicker } from '../fare/shared'
import { PhotoViewer } from '../ui/PhotoViewer'
import { removeSheet, sheetPhotoSrc, SHEET_PHOTO_SIDE, uploadSheet } from './sheet-photos'

// La foto de la hoja del reporte de un trabajo, para el correo que pide su
// revisión o para ver otra vez lo cotejado: se ve, se quita y se pone otra
// (cámara o galería).

/** Lo que dice junto a las fotos y cuando no hay */
export interface SheetPhotosTexts {
  readonly kept: (count: number) => string
  readonly missing: string
}

const EMAIL_TEXTS: SheetPhotosTexts = {
  kept: count => `${count === 1 ? 'La foto de la hoja va' : 'Las fotos de la hoja van'} en el correo. Tócala para ver que sea la de este trabajo.`,
  missing: 'Falta la foto de la hoja: agrégala para que vean lo que pagaron',
}

interface SheetPhotosFieldProps {
  readonly jobId: string
  /** null: todavía cargando */
  readonly photos: readonly string[] | null
  readonly onChange: (photos: string[]) => void
  /** Al tocar una foto (si no, se abre grande aquí) */
  readonly onView?: (index: number) => void
  readonly texts?: SheetPhotosTexts
}

export function SheetPhotosField({ jobId, photos, onChange, onView, texts = EMAIL_TEXTS }: SheetPhotosFieldProps) {
  const [viewing, setViewing] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const add = async (file: File | undefined) => {
    if (!file) return
    setBusy(true)
    setError(null)
    const result = await uploadSheet(file, [jobId])
    setBusy(false)
    if (result.ok) onChange(result.data[jobId] ?? [])
    else setError(result.error)
  }

  const remove = async (photoId: string) => {
    setBusy(true)
    setError(null)
    const result = await removeSheet(photoId)
    setBusy(false)
    if (result.ok || result.status === 404) onChange((photos ?? []).filter(id => id !== photoId))
    else setError(result.error)
  }

  if (photos === null) return <p className="flex items-center gap-2 text-[12px] text-ink-2"><Loader2 className="h-3.5 w-3.5 animate-spin" />Buscando la foto de la hoja…</p>

  return (
    <div className="space-y-2">
      {photos.length > 0 ? (
        <div className="flex flex-wrap items-center gap-2">
          {photos.map((id, i) => (
            <span key={id} className="relative h-20 w-16 overflow-hidden rounded-lg border border-ink/[0.16] bg-ink/[0.04]">
              <button type="button" onClick={() => (onView ? onView(i) : setViewing(i))} aria-label={`Ver la foto ${i + 1} de la hoja`} className="block h-full w-full touch-manipulation">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={sheetPhotoSrc(id)} alt="" className="h-full w-full object-cover" />
              </button>
              <button type="button" onClick={() => void remove(id)} disabled={busy} aria-label={`Quitar la foto ${i + 1} de la hoja`} className="absolute right-0 top-0 flex h-9 w-9 items-start justify-end p-1 disabled:opacity-50 touch-manipulation">
                <span className="rounded-full bg-black/60 p-1 text-white"><X className="h-3 w-3" /></span>
              </button>
            </span>
          ))}
          <span className="min-w-0 flex-1 text-[12px] leading-snug text-ink-2">{texts.kept(photos.length)}</span>
        </div>
      ) : (
        <>
          <p className="flex items-start gap-1.5 text-[12px] font-semibold text-amber-800"><CircleAlert className="mt-0.5 h-3.5 w-3.5 flex-shrink-0" />{texts.missing}</p>
          <PhotoPicker
            files={[]}
            max={1}
            title="Tomar foto"
            hint=""
            camera
            compact
            disabled={busy}
            cameraHint="Toda la hoja, derecha y con buena luz"
            maxSide={SHEET_PHOTO_SIDE}
            onChange={files => void add(files[0])}
          />
        </>
      )}
      {busy && <p className="flex items-center gap-2 text-[12px] text-ink-2"><Loader2 className="h-3.5 w-3.5 animate-spin" />Guardando…</p>}
      {error && <p role="alert" className="text-[12px] text-red-600">{error}</p>}
      {viewing !== null && (
        <PhotoViewer
          photos={photos.map(id => ({ id }))}
          srcOf={photo => sheetPhotoSrc(photo.id)}
          name="Hoja"
          label="Hoja del reporte de pago"
          index={viewing}
          onIndexChange={setViewing}
          onClose={() => setViewing(null)}
        />
      )}
    </div>
  )
}
