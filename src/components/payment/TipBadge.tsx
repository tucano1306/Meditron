'use client'

import type { CSSProperties } from 'react'
import { formatCurrency } from '@/lib/utils'

// La propina cash del trabajo (lo extra que regala el cliente, aparte del
// pago): en verde y con un festejo si hubo, en rojo y con una carita triste si
// no. La animación se ve una vez al abrir el trabajo (y de nuevo si la propina
// aparece o se quita).

/** Papelitos del festejo: hacia dónde vuelan, cómo giran, color y retraso */
const CONFETTI = [
  { dx: -34, dy: -20, rot: -160, color: '#10b981', delay: 0 },
  { dx: -22, dy: -30, rot: 120, color: '#f59e0b', delay: 40 },
  { dx: -6, dy: -34, rot: -90, color: '#3b82f6', delay: 10 },
  { dx: 10, dy: -32, rot: 200, color: '#ec4899', delay: 60 },
  { dx: 26, dy: -26, rot: -140, color: '#10b981', delay: 20 },
  { dx: 38, dy: -12, rot: 170, color: '#f59e0b', delay: 50 },
  { dx: -40, dy: 4, rot: 90, color: '#ec4899', delay: 30 },
  { dx: 42, dy: 8, rot: -110, color: '#3b82f6', delay: 70 },
  { dx: -18, dy: 18, rot: 150, color: '#f59e0b', delay: 80 },
  { dx: 20, dy: 20, rot: -170, color: '#10b981', delay: 30 },
] as const

/**
 * Papelitos que salen del centro de su contenedor (que debe ser `relative`).
 * `spread` agranda el vuelo; `delay` espera a que rebote lo que festeja.
 */
export function ConfettiBurst({ spread = 1, delay = 150 }: { readonly spread?: number; readonly delay?: number }) {
  return (
    <span className="pointer-events-none absolute inset-0" aria-hidden>
      {CONFETTI.map((piece, i) => (
        <span
          key={i}
          className="animate-confetti absolute left-1/2 top-1/2 h-1.5 w-1 rounded-[1px]"
          style={{
            backgroundColor: piece.color,
            '--dx': `${piece.dx * spread}px`,
            '--dy': `${piece.dy * spread}px`,
            '--rot': `${piece.rot}deg`,
            animationDelay: `${delay + piece.delay}ms`,
          } as CSSProperties}
        />
      ))}
    </span>
  )
}

export function TipBadge({ tip, label }: { readonly tip: number; readonly label: string }) {
  if (tip > 0) {
    return (
      <span key="tip" className="relative inline-flex">
        <span className="animate-tip-cheer inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 font-semibold text-emerald-700 ring-1 ring-emerald-200">
          <span className="animate-tip-party inline-block" aria-hidden>🎉</span>
          + {label} {formatCurrency(tip)}
        </span>
        <ConfettiBurst />
      </span>
    )
  }

  return (
    <span key="none" className="animate-tip-sigh inline-flex items-center gap-1 rounded-full bg-red-50 px-2 py-0.5 font-semibold text-red-600 ring-1 ring-red-200">
      <span className="relative inline-block" aria-hidden>
        <span className="animate-tip-sad inline-block">😞</span>
        <span className="animate-tear absolute left-[3px] top-[9px] h-[5px] w-[3px] rounded-full bg-sky-400" />
      </span>
      Sin {label.charAt(0).toLowerCase()}{label.slice(1)}
    </span>
  )
}
