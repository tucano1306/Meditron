'use client'

// Visor de fotos a pantalla completa: se pasa de una a otra deslizando, y se
// agranda con dos dedos, doble toque o la rueda del mouse. Lo usan las capturas
// del GPS y las hojas del reporte de pago.

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { ChevronLeft, ChevronRight, Download, Loader2, ScanText, Trash2, X } from 'lucide-react'

interface PhotoViewerProps<T extends { readonly id: string }> {
  readonly photos: readonly T[]
  /** Dirección de la imagen */
  readonly srcOf: (photo: T) => string
  /** Cómo se llama cada foto ("Captura 1 de 3") */
  readonly name?: string
  readonly label?: string
  /** La que se está viendo */
  readonly index: number
  readonly onIndexChange: (index: number) => void
  readonly onClose: () => void
  /** Con esto se puede descargar y borrar */
  readonly onDelete?: (photo: T) => Promise<boolean>
  /** Llenar el viaje con los datos de esta captura (si la app puede leerla) */
  readonly onUse?: (photo: T) => void
  /** Texto del botón de llenar el viaje */
  readonly useLabel?: string
  /** Datos para comparar con la foto, fijos debajo */
  readonly caption?: ReactNode
}

/** Distancia del dedo (px) a partir de la cual el gesto cuenta como deslizar */
const SWIPE_START = 8
/** Hasta cuánto se puede agrandar la captura */
const MAX_ZOOM = 4
/** Zoom del doble toque */
const TAP_ZOOM = 2.5
/** Tiempo máximo entre los dos toques de un doble toque */
const DOUBLE_TAP_MS = 300
/** Lo que se puede mover el dedo y que siga contando como toque */
const TAP_SLOP = 10

interface Point { readonly x: number; readonly y: number }
/** Zoom de la captura `index`: escala y cuánto está corrida desde el centro */
interface Zoom { readonly index: number; readonly s: number; readonly x: number; readonly y: number }
/** Centro y tamaño del área del visor y tamaño de la foto sin zoom */
interface Box { readonly cx: number; readonly cy: number; readonly bw: number; readonly bh: number; readonly iw: number; readonly ih: number }
type Gesture =
  | { readonly kind: 'wait' } // un dedo abajo, todavía no se sabe qué gesto es
  | { readonly kind: 'off' } // gesto que no hace nada
  | { readonly kind: 'swipe'; readonly width: number }
  | { readonly kind: 'pan'; readonly start: Point; readonly from: Zoom; readonly box: Box }
  | { readonly kind: 'pinch'; readonly dist: number; readonly anchor: Point; readonly s0: number; readonly box: Box }

const noZoom = (index: number): Zoom => ({ index, s: 1, x: 0, y: 0 })
const clampNum = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))
const midpoint = (a: Point, b: Point): Point => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })

function measureBox(area: HTMLElement | null, img: HTMLImageElement | null): Box | null {
  if (!area || !img) return null
  const r = area.getBoundingClientRect()
  return { cx: r.left + r.width / 2, cy: r.top + r.height / 2, bw: r.width, bh: r.height, iw: img.offsetWidth, ih: img.offsetHeight }
}

/** No deja que la foto agrandada se salga dejando un borde negro adentro de la pantalla */
function fitZoom(z: Zoom, box: Box): Zoom {
  if (z.s <= 1) return noZoom(z.index)
  const maxX = Math.max(0, (box.iw * z.s - box.bw) / 2)
  const maxY = Math.max(0, (box.ih * z.s - box.bh) / 2)
  return { ...z, x: clampNum(z.x, -maxX, maxX), y: clampNum(z.y, -maxY, maxY) }
}

/** Cambia la escala a `s` dejando quieto el punto de la pantalla `at` */
function zoomAround(v: Zoom, s: number, at: Point, box: Box): Zoom {
  const px = (at.x - box.cx - v.x) / v.s
  const py = (at.y - box.cy - v.y) / v.s
  return fitZoom({ index: v.index, s, x: at.x - box.cx - s * px, y: at.y - box.cy - s * py }, box)
}

export function PhotoViewer<T extends { readonly id: string }>({
  photos, srcOf, name = 'Captura', label = 'Captura del GPS', index, onIndexChange, onClose, onDelete, onUse, useLabel = 'Llenar el viaje con esta captura', caption,
}: PhotoViewerProps<T>) {
  const [confirming, setConfirming] = useState(false)
  const [deleting, setDeleting] = useState(false)
  // Cuánto se arrastró la tira de fotos mientras el dedo está abajo (null = suelta)
  const [drag, setDrag] = useState<number | null>(null)
  // Zoom de la captura que se está viendo (al pasar a otra vuelve a 1)
  const [zoom, setZoom] = useState<Zoom>(() => noZoom(index))
  // Hay dedos moviendo o pellizcando la foto: sin animación, sigue al dedo
  const [gesturing, setGesturing] = useState(false)
  const areaRef = useRef<HTMLDivElement>(null)
  const imgRef = useRef<HTMLImageElement>(null)
  // El último zoom aplicado (los eventos del dedo llegan más rápido que el render)
  const live = useRef<Zoom>(zoom)
  const pointers = useRef(new Map<number, Point>())
  const gesture = useRef<Gesture | null>(null)
  // Dónde bajó el primer dedo, y si es el segundo toque de un doble toque
  const down = useRef<{ x: number; y: number; time: number; double: boolean } | null>(null)
  // El dedo no se movió (todavía puede ser un toque)
  const tap = useRef(false)
  const lastTap = useRef<{ x: number; y: number; time: number } | null>(null)
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const total = photos.length
  const photo = photos[index]
  const view = zoom.index === index ? zoom : noZoom(index)
  const hasPhoto = photo !== undefined

  const go = useCallback((delta: number) => {
    const next = Math.min(total - 1, Math.max(0, index + delta))
    if (next === index) return
    setConfirming(false)
    live.current = noZoom(next)
    setZoom(live.current)
    onIndexChange(next)
  }, [index, total, onIndexChange])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        // Cierra solo la foto, no la ventana que la contiene
        e.stopPropagation()
        onClose()
      }
      else if (e.key === 'ArrowLeft') go(-1)
      else if (e.key === 'ArrowRight') go(1)
    }
    globalThis.addEventListener('keydown', onKey, true)
    return () => globalThis.removeEventListener('keydown', onKey, true)
  }, [onClose, go])

  // Rueda del mouse (o pellizco del trackpad) en la computadora: zoom donde está el cursor.
  // Va aparte porque React no deja frenar el scroll de la página desde onWheel.
  useEffect(() => {
    const area = areaRef.current
    if (!area || !hasPhoto) return
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      const box = measureBox(area, imgRef.current)
      if (!box) return
      const v = live.current.index === index ? live.current : noZoom(index)
      const s = clampNum(v.s * Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.002)), 1, MAX_ZOOM)
      if (s === v.s) return
      const next = s < 1.05 && s < v.s ? noZoom(index) : zoomAround(v, s, { x: e.clientX, y: e.clientY }, box)
      live.current = next
      setZoom(next)
    }
    area.addEventListener('wheel', onWheel, { passive: false })
    return () => area.removeEventListener('wheel', onWheel)
  }, [index, hasPhoto])

  // Si se cierra antes de que venza la espera del toque, no queda nada pendiente
  useEffect(() => {
    const timer = closeTimer
    return () => { if (timer.current) clearTimeout(timer.current) }
  }, [])

  const current = () => (live.current.index === index ? live.current : noZoom(index))
  const commit = (next: Zoom) => {
    live.current = next
    setZoom(next)
  }
  const measure = () => measureBox(areaRef.current, imgRef.current)
  const cancelClose = () => {
    if (closeTimer.current) clearTimeout(closeTimer.current)
    closeTimer.current = null
  }

  // Con zoom casi en 1, vuelve a la foto entera y centrada
  const settle = () => {
    const v = current()
    if (v.s !== 1 && v.s < 1.05) commit(noZoom(index))
  }

  const startPinch = () => {
    const [a, b] = [...pointers.current.values()]
    const box = measure()
    if (!a || !b || !box) { gesture.current = { kind: 'off' }; return }
    const v = current()
    const mid = midpoint(a, b)
    gesture.current = {
      kind: 'pinch',
      dist: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)),
      // El punto de la foto que quedó entre los dedos: se mantiene entre los dedos
      anchor: { x: (mid.x - box.cx - v.x) / v.s, y: (mid.y - box.cy - v.y) / v.s },
      s0: v.s,
      box,
    }
    setGesturing(true)
  }

  const startPan = (start: Point) => {
    const box = measure()
    gesture.current = box ? { kind: 'pan', start, from: current(), box } : { kind: 'off' }
    setGesturing(true)
  }

  // Doble toque: agranda donde se tocó, o vuelve a la foto entera
  const toggleZoom = (at: Point) => {
    const box = measure()
    if (!box) return
    const v = current()
    commit(v.s > 1 ? noZoom(index) : zoomAround(v, TAP_ZOOM, at, box))
  }

  const onTap = (at: Point, double: boolean) => {
    if (double) { toggleZoom(at); return }
    lastTap.current = { x: at.x, y: at.y, time: Date.now() }
    // Un toque sin zoom cierra el visor, como antes (espera por si es un doble toque)
    if (current().s === 1) closeTimer.current = setTimeout(onClose, DOUBLE_TAP_MS)
  }

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return
    // Las flechas son botones: su clic no es un gesto sobre la foto
    if (e.target instanceof Element && e.target.closest('button')) return
    try {
      e.currentTarget.setPointerCapture(e.pointerId)
    } catch {
      // Sin captura igual funciona mientras el dedo siga sobre el visor
    }
    cancelClose()
    const points = pointers.current
    points.set(e.pointerId, { x: e.clientX, y: e.clientY })
    if (points.size === 1) {
      const now = Date.now()
      const prev = lastTap.current
      const double = !!prev && now - prev.time < DOUBLE_TAP_MS && Math.hypot(e.clientX - prev.x, e.clientY - prev.y) < 40
      down.current = { x: e.clientX, y: e.clientY, time: now, double }
      lastTap.current = null
      tap.current = true
      gesture.current = { kind: 'wait' }
    } else if (points.size === 2) {
      // Dos dedos: pellizcar para hacer zoom
      tap.current = false
      setDrag(null)
      startPinch()
    }
  }

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const points = pointers.current
    const g = gesture.current
    const start = down.current
    if (!points.has(e.pointerId) || !g || !start) return
    points.set(e.pointerId, { x: e.clientX, y: e.clientY })
    const dx = e.clientX - start.x
    const dy = e.clientY - start.y
    if (Math.hypot(dx, dy) > TAP_SLOP) tap.current = false

    if (g.kind === 'pinch') {
      const [a, b] = [...points.values()]
      if (!a || !b) return
      const s = clampNum(g.s0 * Math.hypot(a.x - b.x, a.y - b.y) / g.dist, 1, MAX_ZOOM)
      const mid = midpoint(a, b)
      commit(fitZoom({ index, s, x: mid.x - g.box.cx - s * g.anchor.x, y: mid.y - g.box.cy - s * g.anchor.y }, g.box))
    } else if (g.kind === 'pan') {
      commit(fitZoom({ ...g.from, x: g.from.x + e.clientX - g.start.x, y: g.from.y + e.clientY - g.start.y }, g.box))
    } else if (g.kind === 'swipe') {
      // En la primera y la última la tira se resiste (no hay más fotos)
      const atEdge = (dx > 0 && index === 0) || (dx < 0 && index === total - 1)
      setDrag(atEdge ? dx / 3 : dx)
    } else if (g.kind === 'wait' && Math.hypot(dx, dy) >= SWIPE_START) {
      if (current().s > 1) {
        // Con zoom: el dedo mueve la foto
        startPan({ x: start.x, y: start.y })
      } else if (total > 1 && Math.abs(dx) > Math.abs(dy)) {
        // Sin zoom, de lado: pasa a la otra captura
        gesture.current = { kind: 'swipe', width: e.currentTarget.clientWidth || 1 }
      } else {
        gesture.current = { kind: 'off' }
      }
    }
  }

  const onPointerEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    const points = pointers.current
    if (!points.delete(e.pointerId)) return
    const g = gesture.current
    if (points.size >= 2) { startPinch(); return }
    if (points.size === 1) {
      // De dos dedos a uno: con zoom, el que queda sigue moviendo la foto
      const [rest] = [...points.values()]
      if (g?.kind === 'pinch' && rest && current().s > 1) {
        startPan(rest)
      } else {
        gesture.current = { kind: 'off' }
        settle()
      }
      return
    }

    // Se levantó el último dedo
    const start = down.current
    gesture.current = null
    down.current = null
    setGesturing(false)
    if (g?.kind === 'swipe') {
      if (start && e.type === 'pointerup') {
        const dx = e.clientX - start.x
        const fast = Math.abs(dx) / Math.max(1, Date.now() - start.time) > 0.5
        if (Math.abs(dx) > Math.min(80, g.width * 0.2) || fast) go(dx < 0 ? 1 : -1)
      }
      setDrag(null)
      return
    }
    settle()
    if (e.type === 'pointerup' && tap.current && start && Date.now() - start.time < 500) {
      onTap({ x: e.clientX, y: e.clientY }, start.double)
    }
  }

  const remove = async () => {
    if (!photo || !onDelete) return
    setDeleting(true)
    const ok = await onDelete(photo)
    setDeleting(false)
    if (ok) onClose()
  }

  if (!photo) return null

  const arrow = 'absolute top-1/2 z-10 hidden -translate-y-1/2 rounded-full bg-white/10 p-2.5 text-white hover:bg-white/20 sm:block'

  return createPortal(
    <div role="dialog" aria-modal="true" aria-label={label} className="keep-light fixed inset-0 z-[10000] flex flex-col bg-black/95">
      <div className="flex items-center justify-between gap-2 px-3 py-2 text-white" style={{ paddingTop: 'max(0.5rem, env(safe-area-inset-top))' }}>
        <span className="text-[13px] font-semibold">{name} {index + 1} de {total}</span>
        <button type="button" onClick={onClose} aria-label={`Cerrar ${name.toLowerCase()}`} className="rounded-xl bg-white/10 p-2 hover:bg-white/20">
          <X className="h-5 w-5" />
        </button>
      </div>
      <div
        ref={areaRef}
        className="relative min-h-0 flex-1 overflow-hidden"
        // Los gestos los maneja el visor (la página no deja hacer zoom con los dedos)
        style={{ touchAction: 'none', cursor: view.s > 1 ? 'grab' : undefined }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerEnd}
        onPointerCancel={onPointerEnd}
      >
        {/* Todas las fotos en fila: se desliza la fila con el dedo */}
        <div
          className="flex h-full"
          style={{
            transform: `translateX(calc(${-index * 100}% + ${drag ?? 0}px))`,
            transition: drag === null ? 'transform 250ms ease-out' : 'none',
          }}
        >
          {photos.map((p, i) => (
            <div
              key={p.id}
              aria-hidden={i !== index}
              className="flex h-full w-full flex-shrink-0 items-center justify-center px-2"
            >
              {/* eslint-disable-next-line @next/next/no-img-element -- la imagen sale de la API con sesión o del teléfono */}
              <img
                ref={i === index ? imgRef : undefined}
                src={srcOf(p)}
                alt={`${label} ${i + 1}`}
                draggable={false}
                loading={Math.abs(i - index) <= 1 ? 'eager' : 'lazy'}
                className="max-h-full max-w-full select-none rounded-lg object-contain"
                style={i === index ? {
                  transform: `translate(${view.x}px, ${view.y}px) scale(${view.s})`,
                  transition: gesturing ? 'none' : 'transform 200ms ease-out',
                } : undefined}
              />
            </div>
          ))}
        </div>
        {/* En computadora: flechas (en el celular se desliza con el dedo) */}
        {index > 0 && (
          <button type="button" onClick={() => go(-1)} aria-label={`${name} anterior`} className={`${arrow} left-3`}>
            <ChevronLeft className="h-5 w-5" />
          </button>
        )}
        {index < total - 1 && (
          <button type="button" onClick={() => go(1)} aria-label={`${name} siguiente`} className={`${arrow} right-3`}>
            <ChevronRight className="h-5 w-5" />
          </button>
        )}
      </div>
      {total > 1 && (
        <div className="flex items-center justify-center gap-1.5 pt-3" aria-hidden>
          {photos.map((p, i) => (
            <span key={p.id} className={`h-1.5 rounded-full transition-all ${i === index ? 'w-4 bg-white' : 'w-1.5 bg-white/35'}`} />
          ))}
        </div>
      )}
      {onUse && (
        <div className="flex justify-center px-3 pt-3">
          <button
            type="button"
            onClick={() => onUse(photo)}
            className="inline-flex items-center gap-1.5 rounded-xl bg-white px-4 py-2.5 text-[13px] font-semibold text-gray-900 hover:bg-gray-100"
          >
            <ScanText className="h-4 w-4" /> {useLabel}
          </button>
        </div>
      )}
      {onDelete && (
        <div className="flex items-center justify-center gap-2 px-3 py-3" style={{ paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom))' }}>
          <a
            href={srcOf(photo)}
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
      )}
      {caption && (
        <div className="max-h-[38dvh] overflow-y-auto bg-white px-4 py-3 text-ink" style={{ paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom))' }}>
          {caption}
        </div>
      )}
    </div>,
    document.body
  )
}
