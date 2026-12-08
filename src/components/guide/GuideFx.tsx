import type { CSSProperties, ReactNode } from 'react'
import { Sparkles } from 'lucide-react'

// Efectos de la bienvenida y los festejos de la guía.

/** Rayos de luz detrás del ícono, como una ruleta que gira */
export function GuideRays() {
  return (
    <div
      aria-hidden
      className="absolute left-1/2 top-1/2 h-[460px] w-[460px] -translate-x-1/2 -translate-y-1/2 animate-guide-spin opacity-25"
      style={{ background: 'repeating-conic-gradient(from 0deg, rgb(255 255 255) 0deg 9deg, transparent 9deg 30deg)' }}
    />
  )
}

const SPARKS: readonly CSSProperties[] = [
  { left: '14%', top: '22%', animationDelay: '0s' },
  { left: '80%', top: '18%', animationDelay: '0.5s' },
  { left: '22%', top: '72%', animationDelay: '0.9s' },
  { left: '74%', top: '68%', animationDelay: '0.3s' },
]

/** Destellos que titilan alrededor */
export function GuideSparks() {
  return (
    <>
      {SPARKS.map((style, i) => (
        <Sparkles key={i} aria-hidden className="absolute h-4 w-4 text-white animate-guide-twinkle" style={style} />
      ))}
    </>
  )
}

/** Botón grande con un brillo que pasa y un halo que late */
export function GuideCta({ children, onClick }: { readonly children: ReactNode; readonly onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="relative w-full overflow-hidden rounded-full bg-brand-gradient py-4 text-[16px] font-extrabold tracking-tight text-white shadow-hero animate-guide-glow transition-transform active:scale-[0.98] touch-manipulation"
    >
      <span aria-hidden className="absolute inset-y-0 left-0 w-1/3 bg-gradient-to-r from-transparent via-white/45 to-transparent animate-guide-shine" />
      <span className="relative inline-flex items-center gap-2">{children}</span>
    </button>
  )
}

/** Fondo oscuro de la bienvenida y los festejos */
export const GUIDE_DIALOG = 'fixed inset-0 z-[10050] m-0 flex h-full max-h-none w-full max-w-none items-center justify-center border-0 bg-transparent p-5'
export const GUIDE_BACKDROP = 'absolute inset-0 bg-[#120c2e]/75 backdrop-blur-[2px] animate-fade-in-backdrop'
