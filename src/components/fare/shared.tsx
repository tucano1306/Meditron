'use client'

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Camera, ImageIcon, ImagePlus, Loader2, PenLine, ScanText, X } from 'lucide-react'
import { compressImage, openableImage } from '@/lib/image-client'
import { MAX_TRIP_PHOTO_BYTES } from '@/lib/trip-photos'
import { PAY_ACCENT } from '../payment/shared'
import { CameraCapture, canUseInPageCamera } from './CameraCapture'
import { enterLandscape, isJobPhoto } from './job-photo'
import { JobFrameCamera } from './JobFrameCamera'

// Piezas compartidas de las compañías de % del viaje y de la gasolina: elegir
// fotos, mandarlas a leer, avisos y campos.

export const inputClass = 'mt-1 w-full rounded-lg border border-ink/[0.16] bg-white px-3 py-2.5 text-ink placeholder:text-ink-4 focus:border-brand focus:outline-none'
export const labelClass = 'block text-[12px] font-semibold text-ink'
export const primaryButton = 'flex flex-1 items-center justify-center gap-2 rounded-xl py-3 text-[15px] font-semibold text-white disabled:opacity-50 touch-manipulation active:scale-[0.99]'
export const ghostButton = 'rounded-xl px-4 py-3 text-[14px] font-semibold text-ink-2 hover:bg-ink/[0.06] disabled:opacity-50'

export type ApiResult<T> = { ok: true; data: T } | { ok: false; error: string; status: number }

async function parseResponse<T>(res: Response): Promise<ApiResult<T>> {
  const json = await res.json().catch(() => null) as { success?: boolean; data?: T; error?: string } | null
  if (json?.success) return { ok: true, data: json.data as T }
  return { ok: false, error: json?.error || 'Algo salió mal. Intenta otra vez.', status: res.status }
}

export async function sendJson<T>(url: string, method: string, body?: unknown): Promise<ApiResult<T>> {
  try {
    const res = await fetch(url, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    return parseResponse<T>(res)
  } catch {
    return { ok: false, error: 'Error de conexión', status: 0 }
  }
}

/** Reduce las fotos y las manda en un formulario junto con `fields` */
export async function sendImages<T>(url: string, field: string, files: readonly File[], fields: Record<string, string>, maxSide?: number): Promise<ApiResult<T>> {
  try {
    const form = new FormData()
    for (const [key, value] of Object.entries(fields)) form.append(key, value)
    for (const [i, file] of files.entries()) {
      const { blob } = await compressImage(file, maxSide)
      if (blob.size > MAX_TRIP_PHOTO_BYTES) return { ok: false, error: 'Una imagen es muy grande. Prueba con una captura de pantalla.', status: 413 }
      form.append(field, blob, `imagen-${i + 1}.jpg`)
    }
    const res = await fetch(url, { method: 'POST', body: form })
    return parseResponse<T>(res)
  } catch (error) {
    return { ok: false, error: error instanceof Error && error.message ? error.message : 'Error de conexión', status: 0 }
  }
}

/** La otra forma de hacerlo sin captura: escribirlo a mano (bien a la vista, no un enlace) */
export function ManualEntryButton({ title, hint, onClick }: { readonly title: string; readonly hint: string; readonly onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex w-full items-center gap-3 rounded-xl border border-ink/[0.16] px-4 py-3 text-left transition-colors hover:bg-ink/[0.03] touch-manipulation"
    >
      <span className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-lg bg-ink/[0.06] text-ink">
        <PenLine className="h-4 w-4" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[14px] font-semibold text-ink">{title}</span>
        <span className="block text-[12px] text-ink-2">{hint}</span>
      </span>
    </button>
  )
}

export function ErrorBox({ text }: { readonly text: string }) {
  return <div role="alert" className="rounded-lg border border-[#fecaca] bg-[#fef2f2] px-3 py-2 text-[13px] text-[#dc2626] animate-fade-in">{text}</div>
}

/** Aviso suave (azul, ámbar o verde) con ícono */
/** De qué reporte son las fotos cuando al chofer le paga el dueño del vehículo */
export const HIRED_REPORT_HINT = 'del reporte de pago que te pasa el dueño del vehículo'

export function Notice({ tone = 'info', icon, children }: { readonly tone?: 'info' | 'warn' | 'ok'; readonly icon: ReactNode; readonly children: ReactNode }) {
  const tones = {
    info: 'border-brand/[0.25] bg-brand/[0.06] text-ink',
    warn: 'border-amber-200 bg-amber-50 text-amber-900',
    ok: 'border-emerald-200 bg-emerald-50 text-emerald-900',
  }
  return (
    <div className={`flex items-start gap-2.5 rounded-xl border px-3 py-2.5 text-[12px] leading-relaxed ${tones[tone]}`}>
      <span className="mt-0.5 flex-shrink-0">{icon}</span>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  )
}

/** Mientras la IA lee la imagen */
export function Reading({ text }: { readonly text: string }) {
  return (
    <div className="flex flex-col items-center gap-3 py-10 text-center animate-fade-in" aria-live="polite">
      <span className="relative flex h-14 w-14 items-center justify-center rounded-2xl text-white" style={{ backgroundColor: PAY_ACCENT }}>
        <ScanText className="h-7 w-7" />
        <Loader2 className="absolute -bottom-1.5 -right-1.5 h-5 w-5 animate-spin rounded-full bg-white p-0.5" style={{ color: PAY_ACCENT }} />
      </span>
      <div className="text-[15px] font-semibold text-ink">{text}</div>
      <div className="text-[12px] text-ink-2">Tarda unos segundos</div>
    </div>
  )
}

/** Miniaturas de las fotos elegidas (con botón para quitar) */
function Thumbs({ files, onRemove }: { readonly files: readonly File[]; readonly onRemove?: (index: number) => void }) {
  const urls = useMemo(() => files.map(file => URL.createObjectURL(file)), [files])
  useEffect(() => () => urls.forEach(url => URL.revokeObjectURL(url)), [urls])
  if (files.length === 0) return null
  return (
    <div className="flex flex-wrap gap-2">
      {urls.map((url, i) => (
        // La foto de un trabajo es ancha: se ve entera
        <span key={url} className={`relative overflow-hidden rounded-lg border border-ink/[0.16] bg-ink/[0.04] ${isJobPhoto(files[i]) ? 'h-14 w-44' : 'h-20 w-16'}`}>
          {/* Si el navegador no puede mostrarla (una HEIC de antes), queda el ícono y no una imagen rota */}
          <ImageIcon className="absolute inset-0 m-auto h-5 w-5 text-ink-4" aria-hidden="true" />
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={url} alt={`Imagen ${i + 1}`} onError={event => { event.currentTarget.style.visibility = 'hidden' }} className="relative h-full w-full object-cover" />
          {onRemove && (
            <button type="button" onClick={() => onRemove(i)} aria-label={`Quitar imagen ${i + 1}`} className="absolute right-0.5 top-0.5 rounded-full bg-black/60 p-0.5 text-white">
              <X className="h-3 w-3" />
            </button>
          )}
        </span>
      ))}
    </div>
  )
}

interface PhotoPickerProps {
  readonly files: readonly File[]
  readonly max: number
  readonly title: string
  readonly hint: string
  readonly icon?: ReactNode
  readonly disabled?: boolean
  /**
   * Foto de algo en papel (un ticket): el botón grande abre la cámara dentro
   * de la app (o la del teléfono si no se puede) y debajo se puede elegir de la galería
   */
  readonly camera?: boolean
  /** Con la cámara: lo que dice arriba al tomar la foto */
  readonly cameraHint?: string
  /** Con la cámara: lado más largo de la foto (hojas con letra pequeña) */
  readonly maxSide?: number
  /** El botón cuando ya hay fotos ("Tomar otra" / "Agregar otra") */
  readonly moreTitle?: string
  /** Con la cámara: dos botones pequeños en vez del grande (dentro de una lista) */
  readonly compact?: boolean
  /**
   * Con la cámara: fotos del reporte de pago, un trabajo por foto (con el
   * teléfono de lado, el marco de un trabajo y avisos de cerca, lejos, luz…)
   */
  readonly jobFrame?: boolean
  /** Con jobFrame: también la hoja completa con la cámara de siempre (reportes en tabla o la hoja del total) */
  readonly fullSheet?: boolean
  /** Se eligieron fotos: la lista completa */
  readonly onChange: (files: File[]) => void
}

const secondaryPickButton = 'flex w-full items-center justify-center gap-2 rounded-xl border border-ink/[0.16] bg-white px-2 py-3 text-[14px] font-semibold text-ink transition-colors hover:bg-ink/[0.04] disabled:opacity-50 touch-manipulation'

/** Botón grande para elegir fotos o capturas (cámara o galería) */
export function PhotoPicker({
  files, max, title, hint, icon, disabled = false, camera = false, cameraHint = 'Que se vea todo y se lea bien', maxSide, moreTitle, compact = false, jobFrame = false, fullSheet = false, onChange,
}: PhotoPickerProps) {
  const inputRef = useRef<HTMLInputElement>(null)
  const cameraRef = useRef<HTMLInputElement>(null)
  const [note, setNote] = useState<string | null>(null)
  const [liveCamera, setLiveCamera] = useState(false)
  /** La cámara de un trabajo por foto, con cuántas cabían al abrirla */
  const [jobCamera, setJobCamera] = useState<number | null>(null)
  /** Pasando a JPEG las fotos HEIC que se eligieron */
  const [preparing, setPreparing] = useState(false)
  const room = max - files.length
  const blocked = disabled || preparing

  const add = (chosen: File[]) => {
    if (chosen.length === 0) return
    setNote(chosen.length > room ? `Solo se usan ${max} a la vez` : null)
    onChange([...files, ...chosen.slice(0, room)])
  }

  const pick = async (input: HTMLInputElement) => {
    const chosen = Array.from(input.files ?? []).filter(file => file.type.startsWith('image/') || file.type === '')
    input.value = ''
    if (chosen.length === 0) return
    // Las HEIC se pasan a JPEG aquí: así se ven, se leen y se suben como las demás
    setPreparing(true)
    setNote(null)
    const ready: File[] = []
    let failed: string | null = null
    for (const file of chosen.slice(0, room)) {
      try {
        ready.push(await openableImage(file))
      } catch (error) {
        failed = error instanceof Error ? error.message : 'No se pudo abrir la imagen'
      }
    }
    setPreparing(false)
    if (ready.length > 0) onChange([...files, ...ready])
    setNote(failed ?? (chosen.length > room ? `Solo se usan ${max} a la vez` : null))
  }

  // La cámara se abre dentro de la app; la del teléfono solo si el navegador no puede
  const openCamera = () => {
    if (!canUseInPageCamera()) cameraRef.current?.click()
    else if (jobFrame) {
      // De lado: se pide dentro del toque (si el teléfono no deja, se usa derecha)
      void enterLandscape()
      setJobCamera(room)
    } else setLiveCamera(true)
  }

  return (
    <div className="space-y-2">
      <input ref={inputRef} type="file" accept="image/*" multiple={max > 1} className="hidden" onChange={e => void pick(e.currentTarget)} />
      {camera && (
        // capture: el teléfono abre la cámara directo (sin esto, Android abre la galería)
        <input ref={cameraRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={e => void pick(e.currentTarget)} />
      )}
      {jobCamera !== null && (
        <JobFrameCamera
          maxSide={maxSide ?? 2400}
          room={jobCamera}
          onCapture={file => add([file])}
          onFallback={() => {
            setJobCamera(null)
            cameraRef.current?.click()
          }}
          onClose={() => setJobCamera(null)}
        />
      )}
      {liveCamera && (
        <CameraCapture
          hint={cameraHint}
          maxSide={maxSide}
          onCapture={file => {
            setLiveCamera(false)
            add([file])
          }}
          onFallback={() => {
            setLiveCamera(false)
            cameraRef.current?.click()
          }}
          onClose={() => setLiveCamera(false)}
        />
      )}
      {room > 0 && camera && (
        // Con fotos ya tomadas, tomar otra pasa a segundo plano (lo siguiente lo decide quien la usa)
        <div className={files.length > 0 || compact ? 'grid grid-cols-2 gap-2' : 'space-y-2'}>
          {files.length === 0 && !compact ? (
            <button
              type="button"
              disabled={blocked}
              onClick={openCamera}
              className="flex w-full items-center gap-3 rounded-2xl px-4 py-4 text-left text-white shadow-sm transition-opacity hover:opacity-95 disabled:opacity-50 touch-manipulation active:scale-[0.99]"
              style={{ backgroundColor: PAY_ACCENT }}
            >
              <span className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-xl bg-white/20">
                {icon ?? <Camera className="h-5 w-5" />}
              </span>
              <span className="min-w-0">
                <span className="block text-[15px] font-semibold">{title}</span>
                <span className="block text-[12px] text-white/80">{hint}</span>
              </span>
            </button>
          ) : (
            <button type="button" disabled={blocked} onClick={openCamera} className={secondaryPickButton}>
              <Camera className="h-4 w-4 flex-shrink-0" />
              <span className="truncate">{moreTitle ?? (files.length > 0 ? 'Tomar otra' : title)}</span>
            </button>
          )}
          <button type="button" disabled={blocked} onClick={() => inputRef.current?.click()} className={secondaryPickButton}>
            <ImageIcon className="h-4 w-4 flex-shrink-0" />
            <span className="truncate">{files.length > 0 || compact ? 'De la galería' : 'Elegir de la galería'}</span>
          </button>
        </div>
      )}
      {room > 0 && camera && jobFrame && fullSheet && (
        <button
          type="button"
          disabled={blocked}
          onClick={() => (canUseInPageCamera() ? setLiveCamera(true) : cameraRef.current?.click())}
          className="flex w-full items-center justify-center gap-1.5 py-1 text-[12px] font-semibold text-ink-2 hover:text-ink disabled:opacity-50 touch-manipulation"
        >
          <Camera className="h-3.5 w-3.5" />
          Hoja completa (reporte en tabla o la hoja del total)
        </button>
      )}
      {room > 0 && !camera && (
        <button
          type="button"
          disabled={blocked}
          onClick={() => inputRef.current?.click()}
          className="flex w-full items-center gap-3 rounded-2xl border-2 border-dashed px-4 py-4 text-left transition-colors hover:bg-brand/[0.04] disabled:opacity-50 touch-manipulation"
          style={{ borderColor: `${PAY_ACCENT}88` }}
        >
          <span className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-xl text-white" style={{ backgroundColor: PAY_ACCENT }}>
            {icon ?? <ImagePlus className="h-5 w-5" />}
          </span>
          <span className="min-w-0">
            <span className="block text-[15px] font-semibold text-ink">{files.length > 0 ? (moreTitle ?? 'Agregar otra') : title}</span>
            <span className="block text-[12px] text-ink-2">{hint}</span>
          </span>
        </button>
      )}
      <Thumbs files={files} onRemove={blocked ? undefined : i => onChange(files.filter((_, j) => j !== i))} />
      {preparing && <p className="flex items-center gap-2 text-[12px] text-ink-2" aria-live="polite"><Loader2 className="h-3.5 w-3.5 animate-spin" />Preparando la foto…</p>}
      {note && <p role={note.startsWith('No se pudo') ? 'alert' : undefined} className={`text-[12px] ${note.startsWith('No se pudo') ? 'font-semibold text-red-600' : 'text-ink-2'}`}>{note}</p>}
    </div>
  )
}

/** Interruptor de dos opciones (p. ej. Yo / Mi chofer) */
export function Segmented<T extends string>({ value, options, onChange, label }: {
  readonly value: T
  readonly options: readonly { value: T; label: string }[]
  readonly onChange: (value: T) => void
  readonly label: string
}) {
  return (
    <div className="grid gap-1 rounded-xl bg-ink/[0.06] p-1" style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }} role="radiogroup" aria-label={label}>
      {options.map(option => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={value === option.value}
          onClick={() => onChange(option.value)}
          className={`rounded-lg py-2 text-[13px] font-semibold transition-all touch-manipulation ${value === option.value ? 'bg-white text-ink shadow-sm' : 'text-ink-2'}`}
        >
          {option.label}
        </button>
      ))}
    </div>
  )
}

/** Número escrito por el usuario (acepta coma decimal); null si no es válido */
export function parseAmount(value: string): number | null {
  const n = Number(value.trim().replace(',', '.'))
  return value.trim() !== '' && Number.isFinite(n) ? n : null
}
