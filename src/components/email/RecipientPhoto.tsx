'use client'

import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { Camera, ImageIcon, Loader2, Minus, Plus, UserRound } from 'lucide-react'
import { compressImage } from '@/lib/image-client'
import { RECIPIENT_PHOTO_SIDE } from '@/lib/recipient-photo'
import { ErrorBox, ghostButton, primaryButton } from '../fare/shared'
import { PAY_ACCENT } from '../payment/shared'

// La foto de la persona a quien va el correo de revisión, junto al saludo:
// se toma o se elige, se mueve y se acerca hasta que la cara quede en el
// círculo, y sale nítida (4 veces lo que se ve en el correo).

/** Lado del cuadro donde se acomoda la foto, en px */
const VIEW = 272
const MAX_ZOOM = 4
/** La foto que se abre para recortar: de sobra para la del correo */
const SOURCE_SIDE = 1600

/** "Jason" (del saludo) o, sin nombre, quien recibe el correo */
const photoOf = (name: string | null) => (name ? `la foto de ${name}` : 'la foto de quien recibe el correo')

// ── Tomar o elegir ───────────────────────────────────────────────────────────

/** Tomar la foto con la cámara o elegirla de la galería (una sola) */
function PhotoPickButtons({ disabled = false, large = false, onPick }: { readonly disabled?: boolean; readonly large?: boolean; readonly onPick: (file: File) => void }) {
  const take = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (file) onPick(file)
  }
  const button = `flex min-w-0 flex-1 cursor-pointer items-center justify-center gap-2 rounded-xl border border-ink/[0.16] bg-white font-semibold text-ink shadow-sm touch-manipulation active:scale-[0.99] ${large ? 'px-3 py-3.5 text-[15px]' : 'px-2 py-2 text-[13px]'} ${disabled ? 'pointer-events-none opacity-50' : 'hover:bg-ink/[0.03]'}`
  return (
    <>
      <label className={button}>
        <Camera className="h-4 w-4 flex-shrink-0" />{large ? 'Tomar foto' : 'Cámara'}
        <input type="file" accept="image/*" capture="environment" className="sr-only" disabled={disabled} onChange={take} />
      </label>
      <label className={button}>
        <ImageIcon className="h-4 w-4 flex-shrink-0" />Galería
        <input type="file" accept="image/*" className="sr-only" disabled={disabled} onChange={take} />
      </label>
    </>
  )
}

/** La foto redonda, o el lugar vacío donde va */
function RecipientAvatar({ photo, size }: { readonly photo: string | null; readonly size: number }) {
  return photo
    // eslint-disable-next-line @next/next/no-img-element -- es una data URL del teléfono
    ? <img src={photo} alt="" width={size} height={size} className="flex-shrink-0 rounded-full object-cover ring-1 ring-ink/10" style={{ width: size, height: size }} />
    : (
      <span className="flex flex-shrink-0 items-center justify-center rounded-full border-2 border-dashed border-ink/[0.22] bg-ink/[0.04] text-ink-3" style={{ width: size, height: size }}>
        <UserRound style={{ width: size * 0.45, height: size * 0.45 }} />
      </span>
    )
}

/** En la vista previa: la foto que va junto al saludo, para ponerla, cambiarla o quitarla */
export function RecipientPhotoCard({ name, photo, busy, onPick, onRemove }: {
  readonly name: string | null
  readonly photo: string | null
  readonly busy: boolean
  readonly onPick: (file: File) => void
  readonly onRemove: () => void
}) {
  return (
    <section className="rounded-2xl border border-ink/[0.12] bg-white p-3 shadow-sm">
      <div className="flex items-center gap-3">
        <RecipientAvatar photo={photo} size={48} />
        <div className="min-w-0 flex-1">
          <div className="break-words text-[14px] font-semibold leading-snug text-ink">{photo ? `Con ${photoOf(name)}` : `¿Pones ${photoOf(name)}?`}</div>
          <p className="text-[12px] leading-snug text-ink-2">
            {photo ? 'Va redonda junto al saludo. Queda guardada en este teléfono.' : 'Opcional: va redonda junto al saludo.'}
          </p>
        </div>
      </div>
      <div className="mt-2.5 flex gap-2">
        <PhotoPickButtons disabled={busy} onPick={onPick} />
        {photo && (
          <button type="button" onClick={onRemove} disabled={busy} className="rounded-xl px-3 py-2 text-[13px] font-semibold text-ink-2 hover:bg-ink/[0.05] disabled:opacity-50 touch-manipulation">
            Quitar
          </button>
        )}
      </div>
    </section>
  )
}

/** Antes de enviar sin foto: ¿va la foto de quien lo recibe? */
export function RecipientPhotoAsk({ name, greeting, email, onPick }: {
  readonly name: string | null
  /** El saludo del correo ("Hello, Jason,"), para mostrar dónde va */
  readonly greeting: string | null
  readonly email: string | null
  readonly onPick: (file: File) => void
}) {
  return (
    <div className="space-y-4 py-1">
      <div className="rounded-2xl border border-ink/[0.12] bg-white px-4 py-4 shadow-sm">
        <div className="flex items-center gap-3.5">
          <RecipientAvatar photo={null} size={64} />
          <div className="min-w-0 text-[17px] font-semibold leading-snug text-ink">{greeting ?? 'Hello,'}</div>
        </div>
        <div className="mt-3 space-y-1.5" aria-hidden>
          <div className="h-2 w-full rounded-full bg-ink/[0.07]" />
          <div className="h-2 w-4/5 rounded-full bg-ink/[0.07]" />
        </div>
      </div>
      <div className="text-center">
        <div className="break-words text-[17px] font-bold text-ink">¿Pones {photoOf(name)}?</div>
        <p className="mx-auto mt-1 max-w-[320px] text-[13px] leading-relaxed text-ink-2">
          Es opcional. Va redonda junto al saludo y se ve en Gmail y Outlook. Queda guardada en este teléfono para los próximos correos{email ? <> a <b className="break-all font-semibold text-ink">{email}</b></> : null}.
        </p>
      </div>
      <div className="flex gap-2">
        <PhotoPickButtons large onPick={onPick} />
      </div>
      <p className="text-center text-[12px] text-ink-2">Si no la pones, el correo va como siempre.</p>
    </div>
  )
}

// ── Acomodar en el círculo ───────────────────────────────────────────────────

interface Loaded {
  url: string
  image: HTMLImageElement
  width: number
  height: number
}

interface Placement {
  zoom: number
  /** Cuánto se movió la foto desde el centro, en px del cuadro */
  x: number
  y: number
}

/** Dónde queda la foto en el cuadro: siempre lo cubre entero */
function layout(image: Pick<Loaded, 'width' | 'height'>, place: Placement) {
  const scale = (VIEW / Math.min(image.width, image.height)) * place.zoom
  const width = image.width * scale
  const height = image.height * scale
  const maxX = (width - VIEW) / 2
  const maxY = (height - VIEW) / 2
  const x = Math.max(-maxX, Math.min(maxX, place.x))
  const y = Math.max(-maxY, Math.min(maxY, place.y))
  return { width, height, x, y, left: (VIEW - width) / 2 + x, top: (VIEW - height) / 2 + y }
}

/** En una foto de pie la cara suele estar arriba: se empieza más arriba del centro */
const firstPlacement = (image: Pick<Loaded, 'width' | 'height'>): Placement => {
  const { height } = layout(image, { zoom: 1, x: 0, y: 0 })
  return { zoom: 1, x: 0, y: image.height > image.width ? (height - VIEW) / 2 * 0.45 : 0 }
}

/** Lo que queda en el cuadro, en JPEG: se pone redonda al armar el correo */
function squarePhoto(loaded: Loaded, place: Placement): string {
  const side = RECIPIENT_PHOTO_SIDE
  const canvas = document.createElement('canvas')
  canvas.width = side
  canvas.height = side
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('No se pudo preparar la foto')
  const k = side / VIEW
  const spot = layout(loaded, place)
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, side, side)
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(loaded.image, spot.left * k, spot.top * k, spot.width * k, spot.height * k)
  return canvas.toDataURL('image/jpeg', 0.92)
}

/** Otro acercamiento, con el mismo punto de la foto en el centro */
const zoomed = (place: Placement, zoom: number): Placement => {
  const next = Math.max(1, Math.min(MAX_ZOOM, zoom))
  return { zoom: next, x: place.x * next / place.zoom, y: place.y * next / place.zoom }
}

/**
 * Mueve la foto con el dedo y acércala (con la barra o con dos dedos) hasta
 * que la cara quede dentro del círculo.
 */
export function PhotoCropper({ file, onDone, onCancel }: { readonly file: File; readonly onDone: (photo: string) => void; readonly onCancel: () => void }) {
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [place, setPlace] = useState<Placement>({ zoom: 1, x: 0, y: 0 })
  const pointers = useRef(new Map<number, { x: number; y: number }>())
  const gesture = useRef<{ place: Placement; x: number; y: number; distance: number } | null>(null)

  useEffect(() => {
    let active = true
    let url: string | null = null
    void compressImage(file, SOURCE_SIDE).then(({ blob }) => {
      if (!active) return
      const src = URL.createObjectURL(blob)
      url = src
      const image = new Image()
      image.onload = () => {
        if (!active) return
        const next = { url: src, image, width: image.naturalWidth, height: image.naturalHeight }
        setPlace(firstPlacement(next))
        setLoaded(next)
      }
      image.onerror = () => { if (active) setError('No se pudo abrir la foto. Prueba con otra.') }
      image.src = src
    }).catch((reason: unknown) => {
      if (active) setError(reason instanceof Error ? reason.message : 'No se pudo abrir la foto. Prueba con otra.')
    })
    return () => {
      active = false
      if (url) URL.revokeObjectURL(url)
    }
  }, [file])

  /** Lo que miden los dedos que tocan: su centro y lo separados que están */
  const touch = () => {
    const points = [...pointers.current.values()]
    const x = points.reduce((sum, p) => sum + p.x, 0) / points.length
    const y = points.reduce((sum, p) => sum + p.y, 0) / points.length
    const distance = points.length > 1 ? Math.hypot(points[0].x - points[1].x, points[0].y - points[1].y) : 0
    return { x, y, distance }
  }
  /** Lo que está a la vista, ya dentro de los bordes (para seguir desde ahí) */
  const settled = (value: Placement): Placement => {
    if (!loaded) return value
    const { x, y } = layout(loaded, value)
    return { zoom: value.zoom, x, y }
  }
  const restart = () => {
    gesture.current = pointers.current.size > 0 ? { place: settled(place), ...touch() } : null
  }
  const down = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!loaded) return
    // Sigue al dedo aunque salga del cuadro (si el navegador no puede, igual se mueve adentro)
    try { event.currentTarget.setPointerCapture(event.pointerId) } catch { /* sin captura */ }
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY })
    restart()
  }
  const move = (event: ReactPointerEvent<HTMLDivElement>) => {
    const start = gesture.current
    if (!start || !pointers.current.has(event.pointerId)) return
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY })
    const now = touch()
    const pinch = start.distance > 0 && now.distance > 0
    const scaled = pinch ? zoomed(start.place, start.place.zoom * now.distance / start.distance) : start.place
    setPlace({ zoom: scaled.zoom, x: scaled.x + now.x - start.x, y: scaled.y + now.y - start.y })
  }
  const up = (event: ReactPointerEvent<HTMLDivElement>) => {
    pointers.current.delete(event.pointerId)
    restart()
  }
  const zoomTo = (zoom: number) => setPlace(current => settled(zoomed(settled(current), zoom)))

  const done = () => {
    if (!loaded) return
    try {
      onDone(squarePhoto(loaded, place))
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'No se pudo preparar la foto')
    }
  }

  const spot = loaded ? layout(loaded, place) : null
  return (
    <div className="space-y-3">
      <p className="text-center text-[13px] leading-snug text-ink-2">Mueve la foto con el dedo y acércala hasta que la cara quede dentro del círculo.</p>
      <div
        className="relative mx-auto touch-none select-none overflow-hidden rounded-2xl bg-[#1b1d2a]"
        style={{ width: VIEW, height: VIEW }}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
        role="img"
        aria-label="La foto dentro del círculo"
      >
        {loaded && spot ? (
          // eslint-disable-next-line @next/next/no-img-element -- la foto recién elegida, en el teléfono
          <img src={loaded.url} alt="" draggable={false} className="pointer-events-none absolute max-w-none" style={{ width: spot.width, height: spot.height, left: spot.left, top: spot.top }} />
        ) : !error && (
          <div className="flex h-full items-center justify-center text-white/80"><Loader2 className="h-6 w-6 animate-spin" /></div>
        )}
        <div className="pointer-events-none absolute inset-0 rounded-full border-2 border-white/90" style={{ boxShadow: '0 0 0 400px rgb(15 15 30 / 0.55)' }} />
      </div>
      <div className="mx-auto flex items-center gap-3" style={{ maxWidth: VIEW }}>
        <button type="button" onClick={() => zoomTo(place.zoom - 0.5)} disabled={!loaded || place.zoom <= 1} aria-label="Alejar" className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-full bg-ink/[0.06] text-ink disabled:opacity-40 touch-manipulation"><Minus className="h-4 w-4" /></button>
        <input type="range" min={1} max={MAX_ZOOM} step={0.01} value={place.zoom} disabled={!loaded} onChange={event => zoomTo(Number(event.target.value))} aria-label="Acercar la foto" className="min-w-0 flex-1 accent-brand" />
        <button type="button" onClick={() => zoomTo(place.zoom + 0.5)} disabled={!loaded || place.zoom >= MAX_ZOOM} aria-label="Acercar" className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-full bg-ink/[0.06] text-ink disabled:opacity-40 touch-manipulation"><Plus className="h-4 w-4" /></button>
      </div>
      {error && <ErrorBox text={error} />}
      <div className="flex gap-2 pt-1">
        <button type="button" onClick={onCancel} className={ghostButton}>Cancelar</button>
        <button type="button" onClick={done} disabled={!loaded} className={primaryButton} style={{ backgroundColor: PAY_ACCENT }}>Usar esta foto</button>
      </div>
    </div>
  )
}
