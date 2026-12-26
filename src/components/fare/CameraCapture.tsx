'use client'

import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Check, Loader2, RotateCcw, X, Zap, ZapOff } from 'lucide-react'
import { MAX_IMAGE_SIDE } from '@/lib/image-client'
import { PAY_ACCENT } from '../payment/shared'

// Cámara dentro de la app para fotos de papeles (tickets). Con la cámara del
// teléfono (<input capture>) Android a veces cierra el navegador "por falta de
// memoria" mientras la cámara está abierta y la foto se pierde; aquí la página
// nunca se va. La foto sale ya reducida (máx. MAX_IMAGE_SIDE px).

const JPEG_QUALITY = 0.85

/** El navegador puede abrir la cámara dentro de la página (HTTPS y getUserMedia) */
export function canUseInPageCamera(): boolean {
  return typeof window !== 'undefined'
    && window.isSecureContext
    && typeof navigator.mediaDevices?.getUserMedia === 'function'
}

type TorchCapabilities = MediaTrackCapabilities & { torch?: boolean }
type TorchConstraints = MediaTrackConstraintSet & { torch?: boolean }

type Phase =
  | { kind: 'starting' }
  | { kind: 'live' }
  | { kind: 'shot'; blob: Blob; url: string }
  | { kind: 'error'; text: string }

function errorText(error: unknown): string {
  const name = error instanceof DOMException ? error.name : ''
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return 'La app no tiene permiso para usar la cámara. Dáselo en el candado junto a la dirección, o usa la cámara del teléfono.'
  }
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'No se encontró una cámara en este aparato.'
  if (name === 'NotReadableError' || name === 'AbortError') return 'Otra app está usando la cámara. Ciérrala y prueba otra vez.'
  return 'No se pudo abrir la cámara aquí.'
}

/** El cuadro que se ve ahora, en JPEG reducido */
function frameOf(video: HTMLVideoElement, maxSide: number): Promise<Blob | null> {
  const scale = Math.min(1, maxSide / Math.max(video.videoWidth, video.videoHeight))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(video.videoWidth * scale))
  canvas.height = Math.max(1, Math.round(video.videoHeight * scale))
  const ctx = canvas.getContext('2d')
  if (!ctx) return Promise.resolve(null)
  ctx.drawImage(video, 0, 0, canvas.width, canvas.height)
  return new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', JPEG_QUALITY))
}

interface CameraCaptureProps {
  /** Hint arriba, p. ej. "Que se vea todo el ticket" */
  readonly hint: string
  /** Lado más largo de la foto; más para hojas con letra pequeña (p. ej. reportes) */
  readonly maxSide?: number
  readonly onCapture: (file: File) => void
  /** Usar la cámara del teléfono en su lugar (se llama dentro del toque) */
  readonly onFallback: () => void
  readonly onClose: () => void
}

export function CameraCapture({ hint, maxSide = MAX_IMAGE_SIDE, onCapture, onFallback, onClose }: CameraCaptureProps) {
  // Hojas con letra pequeña: se pide a la cámara más resolución (si la tiene)
  const sharp = maxSide > 1920
  const videoRef = useRef<HTMLVideoElement>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const [phase, setPhase] = useState<Phase>({ kind: 'starting' })
  const [attempt, setAttempt] = useState(0)
  const [taking, setTaking] = useState(false)
  // null: el teléfono no tiene linterna que se pueda prender desde aquí
  const [torch, setTorch] = useState<boolean | null>(null)

  useEffect(() => {
    let cancelled = false
    navigator.mediaDevices
      .getUserMedia({
        audio: false,
        video: { facingMode: { ideal: 'environment' }, width: { ideal: sharp ? 2560 : 1920 }, height: { ideal: sharp ? 1440 : 1080 } },
      })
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
  }, [attempt, sharp])

  // Al volver de otra app el video puede quedar en pausa
  useEffect(() => {
    const resume = () => {
      if (document.visibilityState === 'visible') videoRef.current?.play().catch(() => undefined)
    }
    document.addEventListener('visibilitychange', resume)
    return () => document.removeEventListener('visibilitychange', resume)
  }, [])

  const shotUrl = phase.kind === 'shot' ? phase.url : null
  useEffect(() => () => {
    if (shotUrl) URL.revokeObjectURL(shotUrl)
  }, [shotUrl])

  const take = async () => {
    const video = videoRef.current
    if (!video || phase.kind !== 'live' || taking || !video.videoWidth) return
    setTaking(true)
    const blob = await frameOf(video, maxSide)
    setTaking(false)
    if (!blob) {
      setPhase({ kind: 'error', text: 'No se pudo tomar la foto. Prueba otra vez.' })
      return
    }
    video.pause()
    setPhase({ kind: 'shot', blob, url: URL.createObjectURL(blob) })
  }

  const again = () => {
    videoRef.current?.play().catch(() => undefined)
    setPhase({ kind: 'live' })
  }

  const retry = () => {
    setPhase({ kind: 'starting' })
    setTorch(null)
    setAttempt(n => n + 1)
  }

  const use = () => {
    if (phase.kind !== 'shot') return
    onCapture(new File([phase.blob], 'foto.jpg', { type: 'image/jpeg' }))
  }

  const toggleTorch = async () => {
    const track = streamRef.current?.getVideoTracks()[0]
    if (!track || torch === null) return
    const next: TorchConstraints = { torch: !torch }
    try {
      await track.applyConstraints({ advanced: [next] })
      setTorch(!torch)
    } catch {
      setTorch(null)
    }
  }

  const roundButton = 'flex h-11 w-11 items-center justify-center rounded-full bg-white/15 text-white touch-manipulation active:scale-95'

  return createPortal(
    <div role="dialog" aria-modal="true" aria-label="Cámara" className="keep-light fixed inset-0 z-[10001] flex flex-col bg-black text-white animate-fade-in">
      <div className="pt-safe">
        <div className="flex items-center justify-between gap-3 px-4 py-3">
          <button type="button" onClick={onClose} aria-label="Cerrar la cámara" className={roundButton}>
            <X className="h-5 w-5" />
          </button>
          <span className="min-w-0 flex-1 truncate text-center text-[13px] text-white/80">{hint}</span>
          {torch === null ? <span className="h-11 w-11" aria-hidden /> : (
            <button type="button" onClick={toggleTorch} aria-pressed={torch} aria-label={torch ? 'Apagar la linterna' : 'Prender la linterna'} className={roundButton}>
              {torch ? <Zap className="h-5 w-5 fill-current" /> : <ZapOff className="h-5 w-5" />}
            </button>
          )}
        </div>
      </div>

      <div className="relative min-h-0 flex-1">
        <video
          ref={videoRef}
          autoPlay
          playsInline
          muted
          className={`absolute inset-0 h-full w-full object-contain ${phase.kind === 'live' ? '' : 'invisible'}`}
        />
        {phase.kind === 'shot' && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={phase.url} alt="Foto tomada" className="absolute inset-0 h-full w-full object-contain" />
        )}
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

      <div className="flex min-h-[112px] items-center justify-center gap-3 px-6 pb-safe pt-4">
        {phase.kind === 'shot' && (
          <>
            <button type="button" onClick={again} className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-white/15 py-3.5 text-[15px] font-semibold text-white touch-manipulation">
              <RotateCcw className="h-4 w-4" />
              Otra vez
            </button>
            <button type="button" onClick={use} className="flex flex-1 items-center justify-center gap-2 rounded-xl py-3.5 text-[15px] font-semibold text-white touch-manipulation" style={{ backgroundColor: PAY_ACCENT }}>
              <Check className="h-4 w-4" />
              Usar esta
            </button>
          </>
        )}
        {(phase.kind === 'live' || phase.kind === 'starting') && (
          <button
            type="button"
            onClick={take}
            disabled={phase.kind !== 'live' || taking}
            aria-label="Tomar la foto"
            className="flex h-[72px] w-[72px] items-center justify-center rounded-full border-4 border-white bg-white/85 transition-transform disabled:opacity-40 touch-manipulation active:scale-90"
          >
            {taking && <Loader2 className="h-7 w-7 animate-spin text-ink" />}
          </button>
        )}
      </div>
    </div>,
    document.body
  )
}
