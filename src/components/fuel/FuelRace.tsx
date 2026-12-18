'use client'

import type { CSSProperties } from 'react'
import { Fuel } from 'lucide-react'
import { ConfettiBurst } from '../payment/TipBadge'

// La carrera de la gasolina del viaje: el carrito avanza lo que pagó el Fuel
// Surcharge. Si lo pagó todo, llega a la meta: la bandera ondea y salen
// papelitos. Si no, se queda sin gasolina donde se acabó (tose humo y se
// prende el tanque vacío) y el resto del camino se pinta en gris: lo que salió
// de tu ganancia. Todo espera con la sección (karaoke-wait, globals.css).

/** Ancho del carrito (px): el mismo que el `from` de fuel-drive en globals.css */
const CAR_W = 32
/** Lo que tarda una vuelta de rueda (ms) */
const WHEEL_TURN_MS = 380
/** Acelera y frena justo en la meta */
const EASE_FINISH = 'cubic-bezier(0.5, 0, 0.3, 1)'
/** Se va apagando mientras se le acaba la gasolina */
const EASE_STALL = 'cubic-bezier(0.2, 0.7, 0.3, 1)'

const ms = (n: number) => `${Math.round(n)}ms`
const clampShare = (share: number) => Math.min(100, Math.max(0, share))

/** Lo que tarda el carrito en llegar hasta donde le alcanzó (ms): más camino, más tiempo */
export function raceDriveMs(share: number): number {
  return Math.round(500 + 10 * clampShare(share))
}

const BODY = 'M1.5 12.6C1.5 10.2 2.6 9 4.6 8.7L9.2 8L12.6 4C13.3 3.2 14.2 2.8 15.3 2.8L21.2 2.8C22.4 2.8 23.3 3.3 24 4.1L27.4 8L29 8.3C30.4 8.6 31 9.5 31 10.9L31 12.6C31 13.4 30.4 14 29.6 14L2.9 14C2.1 14 1.5 13.4 1.5 12.6Z'
const WINDOWS = 'M13.7 4.6L11.3 7.9L17 7.9L17 4.2L15.3 4.2C14.6 4.2 14.1 4.3 13.7 4.6ZM18.3 4.2L18.3 7.9L25.4 7.9L22.9 4.9C22.5 4.4 21.9 4.2 21.2 4.2Z'
const WHEELS = [8.5, 24] as const

/** El carrito de lado, mirando a la meta; las ruedas giran mientras avanza */
function RaceCar({ turns, start }: { readonly turns: number; readonly start: number }) {
  const spin: CSSProperties = { animationDelay: ms(start), animationIterationCount: Math.max(1, turns) }
  return (
    <svg viewBox="0 0 32 18" width={CAR_W} height={18} className="block">
      <path d={BODY} className="fill-brand" />
      <path d={WINDOWS} className="fill-white/85" />
      <rect x="28.9" y="9.3" width="1.8" height="1.5" rx="0.6" fill="#fbbf24" />
      <rect x="1.8" y="9.5" width="1.5" height="1.4" rx="0.5" fill="#f87171" />
      {WHEELS.map(cx => (
        <g key={cx} className="animate-fuel-wheel" style={spin}>
          <circle cx={cx} cy="14.2" r="3.4" className="fill-ink" />
          <circle cx={cx} cy="14.2" r="1.3" className="fill-white" />
          <rect x={cx - 0.5} y="11" width="1" height="1.9" rx="0.4" className="fill-white" />
        </g>
      ))}
    </svg>
  )
}

/** Se quedó sin gasolina: humo por detrás y el tanque vacío parpadeando arriba */
function Stalled({ at }: { readonly at: number }) {
  return (
    <>
      {[0, 180, 360].map((delay, i) => (
        <span
          key={delay}
          className="animate-fuel-smoke absolute bottom-0.5 h-2 w-2 rounded-full bg-ink/25"
          style={{ left: -2 - i * 2, animationDelay: ms(at + delay) }}
        />
      ))}
      <span className="absolute inset-x-0 bottom-full mb-0.5 flex justify-center">
        <span
          className="animate-fuel-empty flex h-4 w-4 items-center justify-center rounded-full bg-red-50 text-red-600 ring-1 ring-red-200"
          style={{ animationDelay: ms(at) }}
        >
          <Fuel className="h-2.5 w-2.5" />
        </span>
      </span>
    </>
  )
}

/** Cuadritos de la bandera de meta: columna, fila y si es oscuro */
const CHECKS = [0, 1, 2].flatMap(col => [0, 1].map(row => ({ x: 2 + col * 3.9, y: 2.4 + row * 3.6, dark: (col + row) % 2 === 0 })))

/** La bandera de cuadros de la meta; si el carrito llega, ondea con papelitos */
function FinishFlag({ waves, at }: { readonly waves: boolean; readonly at: number }) {
  return (
    <div className="relative h-7 w-3.5 flex-shrink-0">
      <svg viewBox="0 0 14 28" className="block h-7 w-3.5 overflow-visible">
        <rect x="0.6" y="2" width="1.4" height="26" rx="0.7" className="fill-ink/70" />
        <circle cx="1.3" cy="1.6" r="1.3" fill="#f59e0b" />
        <g className={waves ? 'animate-fuel-flag' : undefined} style={waves ? { animationDelay: ms(at) } : undefined}>
          {CHECKS.map(c => <rect key={`${c.x}-${c.y}`} x={c.x} y={c.y} width="3.9" height="3.6" className={c.dark ? 'fill-ink' : 'fill-white'} />)}
          <rect x="2" y="2.4" width="11.7" height="7.2" fill="none" strokeWidth="0.5" className="stroke-ink" />
        </g>
      </svg>
      {waves && (
        <span className="animate-fuel-reveal absolute -top-0.5 left-1 h-3 w-3.5" style={{ animationDelay: ms(at) }}>
          <ConfettiBurst spread={0.8} delay={at} />
        </span>
      )}
    </div>
  )
}

/**
 * El carrito sale en `start` (ms) y avanza `share` (0–100) del camino: lo que
 * cubrió el Fuel Surcharge de la gasolina. `arrives` cuando lo cubrió todo.
 */
export function FuelRace({ share, arrives, start }: { readonly share: number; readonly arrives: boolean; readonly start: number }) {
  const drive = raceDriveMs(share)
  const end = start + drive
  // Hasta la nariz del carrito: sale con su largo y llega a la meta con el 100%
  const reach = `calc(${CAR_W}px + (100% - ${CAR_W}px) * ${clampShare(share) / 100})`

  return (
    <div className="mt-4 flex items-end" aria-hidden>
      <div className="relative h-7 min-w-0 flex-1">
        <div className="absolute inset-x-0 bottom-0 h-2.5 overflow-hidden rounded-full bg-ink/[0.12]">
          {!arrives && (
            <div className="animate-fuel-rest absolute inset-y-0 right-0 bg-ink/[0.35]" style={{ left: reach, animationDelay: ms(end + 250) }} />
          )}
          <div
            className="absolute inset-x-1.5 top-1/2 z-[1] h-[1.5px] -translate-y-1/2"
            style={{ backgroundImage: 'repeating-linear-gradient(90deg, rgb(255 255 255 / 0.85) 0 5px, transparent 5px 10px)' }}
          />
        </div>
        <div
          className="animate-fuel-drive absolute inset-y-0 left-0"
          style={{ width: reach, animationDelay: ms(start), animationDuration: ms(drive), animationTimingFunction: arrives ? EASE_FINISH : EASE_STALL }}
        >
          <div className="absolute inset-x-0 bottom-0 h-2.5 rounded-full bg-brand" />
          <div className="absolute bottom-1 right-0 z-[2]">
            <div className={arrives ? 'animate-fuel-hop' : 'animate-fuel-sputter'} style={{ animationDelay: ms(end) }}>
              <RaceCar turns={drive / WHEEL_TURN_MS} start={start} />
            </div>
            {!arrives && <Stalled at={end} />}
          </div>
        </div>
      </div>
      <FinishFlag waves={arrives} at={end} />
    </div>
  )
}
