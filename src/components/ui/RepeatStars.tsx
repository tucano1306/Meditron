import { Star } from 'lucide-react'

// Las estrellas de un cliente que repites (ver src/lib/repeat-clients.ts): una
// por cada vez que lo llevaste antes, hasta 5; con más, una estrella y el número.

/** Estrellas que se ven una por una; con más va una y el número */
const MAX_STARS = 5

export function repeatLabel(count: number): string {
  return count === 1 ? 'Cliente repetido: 1 vez antes' : `Cliente repetido: ${count} veces antes`
}

interface RepeatStarsProps {
  /** Las veces que lo llevaste antes (0: no sale nada) */
  readonly count: number | undefined
  /** El tamaño: "sm" en las tarjetas, "md" en el detalle */
  readonly size?: 'sm' | 'md'
  /** false: al lado va escrito (repeatLabel) y las estrellas solo adornan */
  readonly labelled?: boolean
  readonly className?: string
}

export function RepeatStars({ count = 0, size = 'sm', labelled = true, className = '' }: RepeatStarsProps) {
  if (count < 1) return null
  const label = repeatLabel(count)
  const icon = size === 'md' ? 'h-4 w-4' : 'h-3.5 w-3.5'
  const a11y = labelled ? { role: 'img', 'aria-label': label, title: label } : { 'aria-hidden': true }
  return (
    <span {...a11y} data-repeats={count} className={`inline-flex flex-shrink-0 items-center gap-px text-amber-500 ${className}`}>
      {count > MAX_STARS ? (
        <>
          <Star className={`${icon} fill-current`} aria-hidden />
          <span className={`ml-0.5 font-bold leading-none tabular-nums text-amber-700 ${size === 'md' ? 'text-[14px]' : 'text-[12px]'}`} aria-hidden>{count}</span>
        </>
      ) : (
        Array.from({ length: count }, (_, i) => <Star key={i} className={`${icon} fill-current`} aria-hidden />)
      )}
    </span>
  )
}
