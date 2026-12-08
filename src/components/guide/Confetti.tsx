import type { CSSProperties } from 'react'

// Lluvia de papelitos de colores para la bienvenida y los festejos. Las
// posiciones salen del índice (no al azar) para que siempre se vea igual.

const COLORS = ['#7c5cff', '#38bdf8', '#f59e0b', '#ef4444', '#10b981', '#ec4899', '#facc15']

/** Número entre 0 y 1 que depende solo de i y la semilla */
function spread(i: number, seed: number): number {
  const x = Math.sin(i * 12.9898 + seed * 78.233) * 43758.5453
  return x - Math.floor(x)
}

export function Confetti({ count = 36 }: { readonly count?: number }) {
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden">
      {Array.from({ length: count }, (_, i) => {
        const size = 6 + Math.round(spread(i, 1) * 6)
        const round = i % 3 === 0
        const style = {
          left: `${Math.round(spread(i, 2) * 100)}%`,
          top: 0,
          width: size,
          height: round ? size : size * 1.6,
          backgroundColor: COLORS[i % COLORS.length],
          borderRadius: round ? '9999px' : '2px',
          '--drift': `${Math.round((spread(i, 3) - 0.5) * 160)}px`,
          '--spin': `${Math.round(360 + spread(i, 4) * 540)}deg`,
          '--fall': `${(2.2 + spread(i, 5) * 1.6).toFixed(2)}s`,
          '--delay': `${(spread(i, 6) * 0.9).toFixed(2)}s`,
        } as CSSProperties
        return <span key={i} className="absolute animate-guide-fall" style={style} />
      })}
    </div>
  )
}
