'use client'

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Check, Hand, Loader2, RotateCcw, RotateCw, ScanLine, Sun, X, Zap, ZapOff, ZoomIn, ZoomOut } from 'lucide-react'
import { checkJobFrame, edgeWidthOf, grayOf, jobCrop, JOB_FRAME_RATIO, lineY, type Box, type FrameAdvice, type FrameCheck, type JobCrop } from '@/lib/job-frame'
import { PAY_ACCENT } from '../payment/shared'
import { leaveLandscape, markJobPhoto } from './job-photo'

// Cámara del reporte de pago, un trabajo por foto. Con el teléfono de lado se
// ve un marco ancho donde cabe un trabajo; la app mira la imagen varias veces
// por segundo (job-frame.ts) y dice qué falta: luz, acercarse, alejarse,
// moverse, enderezar o quedarse quieto. Solo con todo bien deja tomar la foto,
// y la foto sale recortada entre la línea negra del trabajo y la del siguiente:
// no entra nada de otro trabajo. Se toman varias seguidas (una por trabajo).

/** Ancho de la imagen que se revisa (la de la cámara se reduce a esto) */
const ANALYSIS_WIDTH = 640
const TICK_MS = 200
/** Revisiones seguidas en «listo» para dejar tomar la foto (que no sea de pasada) */
const READY_STREAK = 2
/** Una foto «lista» de hace más que esto ya no sirve (el teléfono se movió) */
const FRESH_MS = 2000
/** Después de esto sin lograrlo, se puede tomar igual (recortada al marco) */
const ESCAPE_MS = 8000
const JPEG_QUALITY = 0.9
/** Pedazo a resolución real donde se mide lo borroso */
const PATCH_MAX = { w: 960, h: 240 }

type TorchCapabilities = MediaTrackCapabilities & { torch?: boolean; focusMode?: string[] }
type CameraConstraints = MediaTrackConstraintSet & { torch?: boolean; focusMode?: string }

type Phase =
  | { kind: 'starting' }
  | { kind: 'live' }
  | { kind: 'shot'; file: File; url: string; exact: boolean }
  | { kind: 'error'; text: string }

/** Dónde está cada cosa en la pantalla (pixeles de CSS dentro del área del video) */
interface Layout {
  readonly width: number
  readonly height: number
  readonly frame: Box
}

/** Lo último que se revisó, para dibujarlo encima del video */
interface View {
  readonly check: FrameCheck
  readonly ready: boolean
  /** Del espacio de la imagen revisada a la pantalla */
  readonly toScreen: (x: number, y: number) => [number, number]
}

/** Un cuadro de la cámara a resolución real con lo que se vio en él */
interface Shot {
  canvas: HTMLCanvasElement
  check: FrameCheck
  frame: Box
  /** Pixeles revisados por pixel de la cámara, y desde qué renglón de la cámara empieza lo revisado */
  k: number
  top: number
  at: number
}

function errorText(error: unknown): string {
  const name = error instanceof DOMException ? error.name : ''
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return 'La app no tiene permiso para usar la cámara. Dáselo en el candado junto a la dirección, o usa la cámara del teléfono.'
  }
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'No se encontró una cámara en este aparato.'
  if (name === 'NotReadableError' || name === 'AbortError') return 'Otra app está usando la cámara. Ciérrala y prueba otra vez.'
  return 'No se pudo abrir la cámara aquí.'
}

/** El marco del trabajo dentro del área del video */
function layoutOf(width: number, height: number): Layout {
  const landscape = width > height
  const w = landscape ? Math.min(width * 0.86, height * 0.74 * JOB_FRAME_RATIO) : width * 0.92
  const h = w / JOB_FRAME_RATIO
  return { width, height, frame: { x: (width - w) / 2, y: (height - h) / 2 + (landscape ? height * 0.04 : 0), w, h } }
}

function context(canvas: HTMLCanvasElement): CanvasRenderingContext2D | null {
  return canvas.getContext('2d', { willReadFrequently: true })
}

function sized(canvas: HTMLCanvasElement, width: number, height: number): HTMLCanvasElement {
  if (canvas.width !== width) canvas.width = width
  if (canvas.height !== height) canvas.height = height
  return canvas
}

interface Measured {
  check: FrameCheck
  frame: Box
  k: number
  top: number
}

/**
 * Revisa un cuadro (del video o de una foto ya tomada): el marco de la pantalla
 * pasado a pixeles de la cámara, una franja reducida alrededor y un pedazo a
 * resolución real para lo borroso.
 */
function measure(source: CanvasImageSource, vw: number, vh: number, layout: Layout, work: HTMLCanvasElement, patch: HTMLCanvasElement): Measured | null {
  const scale = Math.max(layout.width / vw, layout.height / vh)
  const dx = (layout.width - vw * scale) / 2
  const dy = (layout.height - vh * scale) / 2
  const fv = { x: (layout.frame.x - dx) / scale, y: (layout.frame.y - dy) / scale, w: layout.frame.w / scale, h: layout.frame.h / scale }
  // Una franja de tres marcos de alto: se ven las líneas de arriba y de abajo
  const top = Math.max(0, Math.floor(fv.y - fv.h))
  const bottom = Math.min(vh, Math.ceil(fv.y + 2 * fv.h))
  const k = ANALYSIS_WIDTH / vw
  const aw = ANALYSIS_WIDTH
  const ah = Math.max(16, Math.round((bottom - top) * k))
  const ctx = context(sized(work, aw, ah))
  if (!ctx) return null
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(source, 0, top, vw, bottom - top, 0, 0, aw, ah)
  const gray = grayOf(ctx.getImageData(0, 0, aw, ah).data, aw, ah)

  const pw = Math.max(32, Math.round(Math.min(PATCH_MAX.w, fv.w * 0.6)))
  const ph = Math.max(32, Math.round(Math.min(PATCH_MAX.h, fv.h * 0.5)))
  const px = Math.round(Math.min(Math.max(0, fv.x + fv.w / 2 - pw / 2), vw - pw))
  const py = Math.round(Math.min(Math.max(0, fv.y + fv.h / 2 - ph / 2), vh - ph))
  const pctx = context(sized(patch, pw, ph))
  let edgeWidth: number | null = null
  if (pctx) {
    pctx.drawImage(source, px, py, pw, ph, 0, 0, pw, ph)
    edgeWidth = edgeWidthOf(grayOf(pctx.getImageData(0, 0, pw, ph).data, pw, ph))
  }
  const frame = { x: fv.x * k, y: (fv.y - top) * k, w: fv.w * k, h: fv.h * k }
  return { check: checkJobFrame(gray, frame, { edgeWidth, scale: 1 / k }), frame, k, top }
}

/** El recorte en pixeles de la cámara */
function cropOf(shot: Measured): JobCrop {
  const crop = jobCrop(shot.check, shot.frame)
  if (crop) return { cx: crop.cx / shot.k, cy: crop.cy / shot.k + shot.top, w: crop.w / shot.k, h: crop.h / shot.k, angle: crop.angle }
  // Sin la línea del trabajo: lo que está dentro del marco
  const { frame } = shot
  return { cx: (frame.x + frame.w / 2) / shot.k, cy: (frame.y + frame.h / 2) / shot.k + shot.top, w: frame.w / shot.k, h: frame.h / shot.k, angle: 0 }
}

/** El trabajo recortado y derecho, en JPEG */
function renderCrop(source: HTMLCanvasElement, crop: JobCrop, maxSide: number): Promise<Blob | null> {
  const f = Math.min(1, maxSide / Math.max(crop.w, crop.h))
  const out = document.createElement('canvas')
  out.width = Math.max(1, Math.round(crop.w * f))
  out.height = Math.max(1, Math.round(crop.h * f))
  const ctx = out.getContext('2d')
  if (!ctx) return Promise.resolve(null)
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, out.width, out.height)
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  ctx.translate(out.width / 2, out.height / 2)
  ctx.scale(f, f)
  ctx.rotate(-crop.angle)
  ctx.drawImage(source, -crop.cx, -crop.cy)
  return new Promise(resolve => out.toBlob(resolve, 'image/jpeg', JPEG_QUALITY))
}

const ADVICE: Record<Exclude<FrameAdvice, 'ok'>, { text: string; icon: ReactNode }> = {
  dark: { text: 'Muy oscura: busca más luz', icon: <Sun className="h-5 w-5" /> },
  empty: { text: 'Pon un trabajo dentro del marco', icon: <ScanLine className="h-5 w-5" /> },
  far: { text: 'Muy lejos: acércate', icon: <ZoomIn className="h-5 w-5" /> },
  close: { text: 'Muy cerca: aléjate un poco', icon: <ZoomOut className="h-5 w-5" /> },
  up: { text: 'Mueve el teléfono hacia arriba', icon: <ArrowUp className="h-5 w-5" /> },
  down: { text: 'Mueve el teléfono hacia abajo', icon: <ArrowDown className="h-5 w-5" /> },
  left: { text: 'Mueve el teléfono a la izquierda', icon: <ArrowLeft className="h-5 w-5" /> },
  right: { text: 'Mueve el teléfono a la derecha', icon: <ArrowRight className="h-5 w-5" /> },
  tilted: { text: 'Endereza el teléfono', icon: <RotateCw className="h-5 w-5" /> },
  blurry: { text: 'Borrosa: no te muevas', icon: <Hand className="h-5 w-5" /> },
}

interface JobFrameCameraProps {
  /** Lado más largo de la foto recortada */
  readonly maxSide: number
  /** Cuántas fotos más caben */
  readonly room: number
  readonly onCapture: (file: File) => void
  /** Usar la cámara del teléfono en su lugar (se llama dentro del toque) */
  readonly onFallback: () => void
  readonly onClose: () => void
}

export function JobFrameCamera({ maxSide, room, onCapture, onFallback, onClose }: JobFrameCameraProps) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const areaRef = useRef<HTMLDivElement>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const layoutRef = useRef<Layout | null>(null)
  const workRef = useRef<HTMLCanvasElement | null>(null)
  const patchRef = useRef<HTMLCanvasElement | null>(null)
  /** El mejor cuadro «listo» de hace poco (a resolución real) y uno libre para el siguiente */
  const bestRef = useRef<Shot | null>(null)
  const spareRef = useRef<HTMLCanvasElement | null>(null)
  const streakRef = useRef(0)
  const [phase, setPhase] = useState<Phase>({ kind: 'starting' })
  const [attempt, setAttempt] = useState(0)
  const [layout, setLayout] = useState<Layout | null>(null)
  const [view, setView] = useState<View | null>(null)
  const [taken, setTaken] = useState(0)
  const [taking, setTaking] = useState(false)
  const [escape, setEscape] = useState(false)
  const [flash, setFlash] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  // null: el teléfono no tiene linterna que se pueda prender desde aquí
  const [torch, setTorch] = useState<boolean | null>(null)
  const left = room - taken

  // La pantalla vuelve a estar derecha al cerrar
  useEffect(() => () => leaveLandscape(), [])

  useEffect(() => {
    let cancelled = false
    navigator.mediaDevices
      .getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 2560 }, height: { ideal: 1440 } } })
      .then(async stream => {
        if (cancelled) {
          stream.getTracks().forEach(track => track.stop())
          return
        }
        streamRef.current = stream
        const track = stream.getVideoTracks()[0]
        track?.addEventListener('ended', () => {
          if (!cancelled) setPhase({ kind: 'error', text: 'La cámara se cerró.' })
        })
        const capabilities = track?.getCapabilities?.() as TorchCapabilities | undefined
        setTorch(capabilities?.torch ? false : null)
        // Enfoque continuo: las letras siempre nítidas al acercarse o alejarse
        if (capabilities?.focusMode?.includes('continuous')) {
          const focus: CameraConstraints = { focusMode: 'continuous' }
          await track?.applyConstraints({ advanced: [focus] }).catch(() => undefined)
        }
        const video = videoRef.current
        if (video) {
          video.srcObject = stream
          await video.play().catch(() => undefined)
        }
        if (!cancelled) setPhase({ kind: 'live' })
      })
      .catch((error: unknown) => {
        if (!cancelled) setPhase({ kind: 'error', text: errorText(error) })
      })
    return () => {
      cancelled = true
      streamRef.current?.getTracks().forEach(track => track.stop())
      streamRef.current = null
    }
  }, [attempt])

  // Al volver de otra app el video puede quedar en pausa
  useEffect(() => {
    const resume = () => {
      if (document.visibilityState === 'visible' && phase.kind === 'live') videoRef.current?.play().catch(() => undefined)
    }
    document.addEventListener('visibilitychange', resume)
    return () => document.removeEventListener('visibilitychange', resume)
  }, [phase.kind])

  // El marco se acomoda al tamaño de la pantalla (de lado o derecha)
  useLayoutEffect(() => {
    const area = areaRef.current
    if (!area) return
    const update = () => {
      const next = layoutOf(area.clientWidth, area.clientHeight)
      layoutRef.current = next
      setLayout(next)
    }
    update()
    const observer = new ResizeObserver(update)
    observer.observe(area)
    return () => observer.disconnect()
  }, [])

  // Revisar la imagen varias veces por segundo mientras la cámara está en vivo
  useEffect(() => {
    if (phase.kind !== 'live') return
    let stopped = false
    let timer: ReturnType<typeof setTimeout> | undefined
    streakRef.current = 0
    const tick = () => {
      if (stopped) return
      const video = videoRef.current
      const current = layoutRef.current
      if (video && current && video.videoWidth > 0 && document.visibilityState === 'visible') {
        try {
          const work = workRef.current ?? (workRef.current = document.createElement('canvas'))
          const patch = patchRef.current ?? (patchRef.current = document.createElement('canvas'))
          const vw = video.videoWidth
          const vh = video.videoHeight
          const seen = measure(video, vw, vh, current, work, patch)
          if (seen) {
            const ok = seen.check.advice === 'ok'
            streakRef.current = ok ? streakRef.current + 1 : 0
            const now = performance.now()
            const best = bestRef.current
            // Se guarda el cuadro «listo» más nítido: es la foto, sin el temblor del toque
            if (ok && (!best || now - best.at > FRESH_MS || (seen.check.blur ?? 1) <= (best.check.blur ?? 1))) {
              const canvas = sized(spareRef.current ?? document.createElement('canvas'), vw, vh)
              canvas.getContext('2d')?.drawImage(video, 0, 0, vw, vh)
              spareRef.current = best?.canvas ?? null
              bestRef.current = { canvas, ...seen, at: now }
            }
            const scale = Math.max(current.width / vw, current.height / vh)
            const dx = (current.width - vw * scale) / 2
            const dy = (current.height - vh * scale) / 2
            setView({
              check: seen.check,
              ready: streakRef.current >= READY_STREAK,
              toScreen: (x, y) => [(x / seen.k) * scale + dx, (y / seen.k + seen.top) * scale + dy],
            })
          }
        } catch {
          // un cuadro que no se pudo leer: se revisa el siguiente
        }
      }
      timer = setTimeout(tick, TICK_MS)
    }
    timer = setTimeout(tick, 250)
    const escapeTimer = setTimeout(() => setEscape(true), ESCAPE_MS)
    return () => {
      stopped = true
      clearTimeout(timer)
      clearTimeout(escapeTimer)
    }
  }, [phase.kind, taken])

  const shotUrl = phase.kind === 'shot' ? phase.url : null
  useEffect(() => () => {
    if (shotUrl) URL.revokeObjectURL(shotUrl)
  }, [shotUrl])

  useEffect(() => {
    if (!note) return
    const timer = setTimeout(() => setNote(null), 2500)
    return () => clearTimeout(timer)
  }, [note])

  const ready = Boolean(view?.ready)
  const canShoot = phase.kind === 'live' && !taking && (ready || escape)

  const take = async () => {
    const video = videoRef.current
    const current = layoutRef.current
    if (!video || !current || !canShoot || !video.videoWidth) return
    setTaking(true)
    setFlash(true)
    setTimeout(() => setFlash(false), 180)
    navigator.vibrate?.(25)
    try {
      const best = bestRef.current
      let shot: Shot | null = best && ready && performance.now() - best.at < FRESH_MS ? best : null
      if (!shot) {
        // Tomarla así: el cuadro de ahora, recortado por su línea o por el marco
        const vw = video.videoWidth
        const vh = video.videoHeight
        const canvas = sized(spareRef.current ?? document.createElement('canvas'), vw, vh)
        canvas.getContext('2d')?.drawImage(video, 0, 0, vw, vh)
        spareRef.current = null
        const work = workRef.current ?? (workRef.current = document.createElement('canvas'))
        const patch = patchRef.current ?? (patchRef.current = document.createElement('canvas'))
        const seen = measure(canvas, vw, vh, current, work, patch)
        if (seen) shot = { canvas, ...seen, at: performance.now() }
      }
      const blob = shot ? await renderCrop(shot.canvas, cropOf(shot), maxSide) : null
      if (!blob || !shot) {
        setPhase({ kind: 'error', text: 'No se pudo tomar la foto. Prueba otra vez.' })
        return
      }
      const file = markJobPhoto(new File([blob], `trabajo-${taken + 1}.jpg`, { type: 'image/jpeg' }))
      video.pause()
      setPhase({ kind: 'shot', file, url: URL.createObjectURL(blob), exact: shot.check.advice === 'ok' })
    } finally {
      setTaking(false)
    }
  }

  const again = () => {
    videoRef.current?.play().catch(() => undefined)
    setPhase({ kind: 'live' })
  }

  const use = () => {
    if (phase.kind !== 'shot') return
    onCapture(phase.file)
    bestRef.current = null
    setView(null)
    setEscape(false)
    const next = taken + 1
    setTaken(next)
    if (next >= room) {
      onClose()
      return
    }
    setNote('Lista. Ahora el siguiente trabajo')
    videoRef.current?.play().catch(() => undefined)
    setPhase({ kind: 'live' })
  }

  const retry = () => {
    setPhase({ kind: 'starting' })
    setTorch(null)
    setAttempt(n => n + 1)
  }

  const toggleTorch = async () => {
    const track = streamRef.current?.getVideoTracks()[0]
    if (!track || torch === null) return
    const next: CameraConstraints = { torch: !torch }
    try {
      await track.applyConstraints({ advanced: [next] })
      setTorch(!torch)
    } catch {
      setTorch(null)
    }
  }

  const landscape = layout ? layout.width > layout.height : false
  const advice = view?.check.advice ?? null
  const tone = !view ? 'white' : ready ? '#10b981' : advice === 'ok' ? '#a7f3d0' : '#fbbf24'
  const message = phase.kind !== 'live'
    ? null
    : note
      ? { text: note, icon: <Check className="h-5 w-5" /> }
      : !view
        ? { text: 'Pon un trabajo dentro del marco', icon: <ScanLine className="h-5 w-5" /> }
        : advice === 'ok'
          ? { text: ready ? '¡Listo! Toma la foto' : 'Así… quieto', icon: <Check className="h-5 w-5" /> }
          : ADVICE[advice ?? 'empty']
  const darkTip = advice === 'dark' && torch === false

  const roundButton = 'flex h-11 w-11 items-center justify-center rounded-full bg-white/15 text-white touch-manipulation active:scale-95'
  const frame = layout?.frame

  // La línea negra que se encontró (y hasta dónde llega el trabajo)
  const found = phase.kind === 'live' && view?.check.top ? (() => {
    const { top, bottom, end } = view.check
    if (!top) return null
    const [ax, ay] = view.toScreen(top.x0, lineY(top, top.x0))
    const [bx, by] = view.toScreen(top.x1, lineY(top, top.x1))
    let lower: [number, number, number, number] | null = null
    if (bottom) {
      const [cx, cy] = view.toScreen(top.x1, lineY(bottom, top.x1))
      const [dx, dy] = view.toScreen(top.x0, lineY(bottom, top.x0))
      lower = [cx, cy, dx, dy]
    } else if (end !== null) {
      const [cx, cy] = view.toScreen(top.x1, end + (lineY(top, top.x1) - lineY(top, (top.x0 + top.x1) / 2)))
      const [dx, dy] = view.toScreen(top.x0, end + (lineY(top, top.x0) - lineY(top, (top.x0 + top.x1) / 2)))
      lower = [cx, cy, dx, dy]
    }
    return { ax, ay, bx, by, lower }
  })() : null

  const shutter = (
    <button
      type="button"
      onClick={() => void take()}
      disabled={!canShoot}
      aria-label={ready || !escape ? 'Tomar la foto' : 'Tomarla así'}
      className="flex h-[72px] w-[72px] flex-shrink-0 items-center justify-center rounded-full border-4 transition-all disabled:opacity-35 touch-manipulation active:scale-90"
      style={{ borderColor: ready ? '#10b981' : 'white', backgroundColor: ready ? 'rgba(16,185,129,0.85)' : 'rgba(255,255,255,0.85)' }}
    >
      {taking ? <Loader2 className="h-7 w-7 animate-spin text-ink" /> : ready && <Check className="h-8 w-8 text-white" />}
    </button>
  )
  const escapeText = escape && !ready && phase.kind === 'live' ? <span className="text-center text-[11px] font-semibold leading-tight text-amber-200">Tomarla así</span> : null
  // De lado va en la columna angosta: el número arriba y «Terminar» abajo
  const doneButton = taken > 0 && phase.kind !== 'shot' ? (
    landscape ? (
      <button type="button" onClick={onClose} className="flex w-[92px] flex-col items-center gap-0.5 rounded-xl bg-white py-2 text-[13px] font-semibold text-ink touch-manipulation active:scale-95">
        <span className="flex items-center gap-1 tabular-nums"><Check className="h-4 w-4" />{taken}</span>
        <span>Terminar</span>
      </button>
    ) : (
      <button type="button" onClick={onClose} className="flex items-center gap-1.5 whitespace-nowrap rounded-full bg-white px-4 py-2 text-[14px] font-semibold text-ink touch-manipulation active:scale-95">
        <Check className="h-4 w-4" />Terminar · {taken}
      </button>
    )
  ) : null
  const torchButton = torch === null ? <span className="h-11 w-11" aria-hidden /> : (
    <button type="button" onClick={() => void toggleTorch()} aria-pressed={torch} aria-label={torch ? 'Apagar la linterna' : 'Prender la linterna'} className={roundButton}>
      {torch ? <Zap className="h-5 w-5 fill-current" /> : <ZapOff className="h-5 w-5" />}
    </button>
  )
  const closeButton = (
    <button type="button" onClick={onClose} aria-label="Cerrar la cámara" className={roundButton}>
      <X className="h-5 w-5" />
    </button>
  )

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Cámara del reporte"
      className={`keep-light fixed inset-0 z-[10001] flex bg-black text-white animate-fade-in ${landscape ? 'flex-row' : 'flex-col'}`}
      style={{ paddingLeft: 'env(safe-area-inset-left)', paddingRight: 'env(safe-area-inset-right)' }}
    >
      {!landscape && (
        <div className="pt-safe">
          <div className="flex items-center justify-between gap-3 px-4 py-2">
            {closeButton}
            <span className="min-w-0 flex-1 truncate text-center text-[13px] text-white/80">Un trabajo por foto</span>
            {torchButton}
          </div>
        </div>
      )}

      <div ref={areaRef} className="relative min-h-0 min-w-0 flex-1 overflow-hidden">
        <video
          ref={videoRef}
          autoPlay
          playsInline
          muted
          className={`absolute inset-0 h-full w-full object-cover ${phase.kind === 'live' ? '' : 'invisible'}`}
        />
        {phase.kind === 'live' && frame && layout && (
          <svg className="pointer-events-none absolute inset-0 h-full w-full" width={layout.width} height={layout.height} aria-hidden>
            <defs>
              <mask id="job-frame-hole">
                <rect width={layout.width} height={layout.height} fill="white" />
                <rect x={frame.x} y={frame.y} width={frame.w} height={frame.h} rx={14} fill="black" />
              </mask>
            </defs>
            <rect width={layout.width} height={layout.height} fill="rgba(0,0,0,0.5)" mask="url(#job-frame-hole)" />
            <rect x={frame.x} y={frame.y} width={frame.w} height={frame.h} rx={14} fill="none" stroke={tone} strokeWidth={3} style={{ transition: 'stroke 0.2s' }} />
            {/* Dónde va la línea negra del trabajo */}
            {!found && (
              <>
                <line x1={frame.x + 16} x2={frame.x + frame.w - 16} y1={frame.y + frame.h * 0.1} y2={frame.y + frame.h * 0.1} stroke="white" strokeOpacity={0.7} strokeWidth={2} strokeDasharray="10 8" />
                {/* Con borde oscuro: se lee encima de las letras del reporte */}
                <text x={frame.x + 18} y={frame.y + frame.h * 0.1 - 7} fill="white" fontSize={12} fontWeight={600} stroke="rgba(0,0,0,0.7)" strokeWidth={3} paintOrder="stroke">Línea negra del trabajo aquí</text>
              </>
            )}
            {found && (
              <>
                {found.lower && (
                  <polygon
                    points={`${found.ax},${found.ay} ${found.bx},${found.by} ${found.lower[0]},${found.lower[1]} ${found.lower[2]},${found.lower[3]}`}
                    fill={ready ? 'rgba(16,185,129,0.16)' : 'rgba(251,191,36,0.10)'}
                  />
                )}
                <line x1={found.ax} y1={found.ay} x2={found.bx} y2={found.by} stroke={tone} strokeWidth={3} strokeLinecap="round" />
              </>
            )}
          </svg>
        )}
        {phase.kind === 'live' && message && frame && (
          <div className="pointer-events-none absolute inset-x-0 flex flex-col items-center gap-1 px-3" style={{ top: Math.max(8, frame.y - 52) }} aria-live="polite">
            <span
              className="flex max-w-full items-center gap-2 rounded-full px-4 py-2 text-[15px] font-bold shadow-lg"
              style={{ backgroundColor: ready ? '#059669' : 'rgba(0,0,0,0.72)', color: ready ? 'white' : advice === 'ok' ? '#a7f3d0' : '#fde68a' }}
            >
              {message.icon}
              <span className="truncate">{message.text}</span>
            </span>
            {darkTip && <span className="rounded-full bg-black/60 px-3 py-1 text-[12px] text-white/90">Prende la linterna</span>}
          </div>
        )}
        {phase.kind === 'shot' && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-black p-4">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={phase.url} alt="El trabajo recortado" className="max-h-[70%] max-w-full rounded-lg bg-white object-contain shadow-xl" />
            <p className="max-w-md text-center text-[13px] text-white/85">
              {phase.exact ? '¿Se lee todo el trabajo? Si sí, úsala.' : 'Revisa que se lea todo el trabajo y nada de otro.'}
            </p>
          </div>
        )}
        {flash && <div className="pointer-events-none absolute inset-0 bg-white/70" />}
        {phase.kind === 'starting' && (
          <div className="absolute inset-0 flex items-center justify-center">
            <Loader2 className="h-8 w-8 animate-spin text-white/70" />
          </div>
        )}
        {phase.kind === 'error' && (
          <div role="alert" className="absolute inset-0 flex flex-col items-center justify-center gap-4 px-8 text-center">
            <p className="text-[15px] leading-relaxed text-white/90">{phase.text}</p>
            <button type="button" onClick={onFallback} className="w-full max-w-xs rounded-xl py-3 text-[15px] font-semibold text-white touch-manipulation" style={{ backgroundColor: PAY_ACCENT }}>
              Usar la cámara del teléfono
            </button>
            <button type="button" onClick={retry} className="w-full max-w-xs rounded-xl bg-white/15 py-3 text-[14px] font-semibold text-white touch-manipulation">
              Probar otra vez
            </button>
          </div>
        )}
      </div>

      {landscape ? (
        <div className="flex w-[104px] flex-shrink-0 flex-col items-center justify-between gap-2 py-3 pb-safe pt-safe">
          {closeButton}
          {phase.kind === 'shot' ? (
            <div className="flex flex-col gap-2">
              <button type="button" onClick={use} className="flex w-[92px] flex-col items-center gap-1 rounded-xl py-2.5 text-[13px] font-semibold text-white touch-manipulation" style={{ backgroundColor: PAY_ACCENT }}>
                <Check className="h-5 w-5" />Usar esta
              </button>
              <button type="button" onClick={again} className="flex w-[92px] flex-col items-center gap-1 rounded-xl bg-white/15 py-2.5 text-[13px] font-semibold text-white touch-manipulation">
                <RotateCcw className="h-5 w-5" />Otra vez
              </button>
            </div>
          ) : (
            <div className="flex flex-col items-center gap-1.5">
              {shutter}
              {escapeText}
            </div>
          )}
          <div className="flex flex-col items-center gap-2">
            {torchButton}
            {doneButton}
            {left > 1 && taken > 0 && <span className="sr-only">{left} más</span>}
          </div>
        </div>
      ) : (
        <div className="flex min-h-[112px] items-center justify-center gap-3 px-6 pb-safe pt-3">
          {phase.kind === 'shot' ? (
            <>
              <button type="button" onClick={again} className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-white/15 py-3.5 text-[15px] font-semibold text-white touch-manipulation">
                <RotateCcw className="h-4 w-4" />Otra vez
              </button>
              <button type="button" onClick={use} className="flex flex-1 items-center justify-center gap-2 rounded-xl py-3.5 text-[15px] font-semibold text-white touch-manipulation" style={{ backgroundColor: PAY_ACCENT }}>
                <Check className="h-4 w-4" />Usar esta
              </button>
            </>
          ) : (
            <>
              <div className="flex flex-1 justify-start">{doneButton}</div>
              <div className="flex flex-col items-center gap-1">
                {shutter}
                {escapeText}
              </div>
              <div className="flex-1" />
            </>
          )}
        </div>
      )}
    </div>,
    document.body
  )
}
