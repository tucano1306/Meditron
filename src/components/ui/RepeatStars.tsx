import { Star } from 'lucide-react'

// Las estrellas de un cliente que repites (ver src/lib/repeat-clients.ts): una
// por cada viaje con él, contando el de la tarjeta (2 viajes, 2 estrellas), hasta
// 5; con más, una estrella y el número.

/** Estrellas que se ven una por una; con más va una y el número */
const MAX_STARS = 5

/** "Cliente repetido: 2 viajes contigo"; de un próximo, que todavía no se hace, "…: su viaje número 2 contigo" */
export function repeatLabel(trips: number, upcoming = false): string {
  return upcoming ? `Cliente repetido: su viaje número ${trips} contigo` : `Cliente repetido: ${trips} viajes contigo`
}

interface RepeatStarsProps {
  /** Los viajes con ese cliente, contando el de la tarjeta (menos de 2: no sale nada) */
  readonly count: number | undefined
  /** El tamaño: "sm" en las tarjetas, "md" en el detalle */
  readonly size?: 'sm' | 'md'
  /** false: al lado va escrito (repeatLabel) y las estrellas solo adornan */
  readonly labelled?: boolean
  /** De un próximo: la etiqueta dice qué viaje será */
  readonly upcoming?: boolean
  readonly className?: string
}

export function RepeatStars({ count = 0, size = 'sm', labelled = true, upcoming = false, className = '' }: RepeatStarsProps) {
  if (count < 2) return null
  const label = repeatLabel(count, upcoming)
  const icon = size === 'md' ? 'h-4 w-4' : 'h-3.5 w-3.5'
  const a11y = labelled ? { role: 'img', 'aria-label': label, title: label } : { 'aria-hidden': true }
  return (
    <span {...a11y} data-trips={count} className={`inline-flex flex-shrink-0 items-center gap-px text-amber-500 ${className}`}>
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
