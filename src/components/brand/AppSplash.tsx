'use client'

import { useEffect, useState } from 'react'
import { BrandLogo } from './BrandLogo'

// Presentación al abrir la app instalada: el logo sobre el fondo con luces de
// colores que se mueven, el nombre y una barrita de carga. Sale cuando la app
// ya responde y no antes de un momento. Solo en la app instalada (en el
// navegador no se ve, ver .app-splash en globals.css); si la app tardara
// demasiado en cargar, el CSS la quita solo.

/** Desde que se abre la app, lo menos que se ve */
const MIN_TOTAL_MS = 1_500
/** Después de que la app ya responde, lo menos que se ve (para que la animación luzca) */
const MIN_AFTER_READY_MS = 500
/** Lo que tarda en desvanecerse (igual que en globals.css) */
const FADE_MS = 450

export function AppSplash() {
  const [phase, setPhase] = useState<'show' | 'leaving' | 'gone'>('show')

  useEffect(() => {
    const wait = Math.max(MIN_AFTER_READY_MS, MIN_TOTAL_MS - performance.now())
    const leave = setTimeout(() => setPhase('leaving'), wait)
    const gone = setTimeout(() => setPhase('gone'), wait + FADE_MS)
    return () => {
      clearTimeout(leave)
      clearTimeout(gone)
    }
  }, [])

  if (phase === 'gone') return null
  return (
    // translate="no": la frase en cada idioma ya va aquí, y se ve antes de que arranque la app
    <div className="app-splash" data-leaving={phase === 'leaving' ? '' : undefined} aria-hidden="true" translate="no">
      <div className="app-splash-glow app-splash-glow-1" />
      <div className="app-splash-glow app-splash-glow-2" />
      <div className="app-splash-glow app-splash-glow-3" />
      <div className="app-splash-dots" />
      <div className="relative flex flex-col items-center">
        <div className="app-splash-logo">
          <BrandLogo className="h-[104px] w-[104px] rounded-[30px]" />
        </div>
        <div className="app-splash-name mt-6 text-[28px] font-extrabold tracking-tight text-ink">Meditron</div>
        <div className="app-splash-tagline mt-1 text-[14px] font-medium text-ink-2">
          <span data-lang="es">Tu tiempo y tus pagos, claros</span>
          <span data-lang="en">Your time and your pay, made clear</span>
        </div>
        <div className="app-splash-bar mt-8" />
      </div>
    </div>
  )
}
