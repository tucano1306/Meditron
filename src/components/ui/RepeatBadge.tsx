'use client'

import { useEffect, useRef, type MouseEvent } from 'react'
import { Banknote } from 'lucide-react'
import { openClientHistory } from '@/components/history/open-history'
import type { HistoryTarget } from '@/lib/client-history'
import { formatCurrency } from '@/lib/utils'
import { RepeatStars, repeatLabel } from './RepeatStars'
import { explodeTip, popBadge } from './tip-explosion'

// Las estrellas de un cliente que repites (una por viaje, contando este) y su
// marca verde: en un trabajo, la propina de ESE viaje; en un próximo, que
// todavía no tiene, la que te dio en los de antes. La marca explota la primera
// vez que se ve desde que abres la app (o desde la búsqueda, con su clave); si
// algo la tapa (el pantallazo de un trabajo nuevo, que ya explota el suyo, o una
// hoja abierta encima), cuando se cierra. Tocarla abre el historial de sus
// viajes (ClientHistorySheet).
// Va dentro del botón de la tarjeta: el toque se queda aquí y no abre el trabajo.

/** Las marcas que ya explotaron desde que se abrió la app (cada una una vez) */
const exploded = new Set<string>()
/** Espera un poco a que la tarjeta se acomode antes de explotar */
const EXPLODE_AFTER_MS = 350
/** Varias marcas a la vista: explotan una tras otra, no todas juntas */
const STAGGER_MS = 700
/** Cuándo explotó la última (para que la siguiente espere su turno) */
let lastBoomAt = 0

/** Con algo encima de la marca, cada cuánto mirar si ya se cerró */
const COVERED_POLL_MS = 700

/** La tapa el pantallazo de un trabajo nuevo (JobAlertScreen) o una hoja abierta que no es la suya */
function covered(el: HTMLElement): boolean {
  if (document.querySelector('[data-job-alert-screen]')) return true
  return Array.from(document.querySelectorAll('dialog[open]')).some(dialog => !dialog.contains(el))
}

/** Cuánto le falta a una marca para su turno (0: ya puede explotar) */
const turnWait = () => Math.max(0, lastBoomAt + STAGGER_MS - Date.now())

interface RepeatBadgeProps {
  /** De qué trabajo o próximo es (para su historial) */
  readonly target: HistoryTarget
  /** Los viajes con ese cliente, contando este (menos de 2: no sale nada) */
  readonly trips: number | undefined
  /**
   * La marca verde: en un trabajo, la propina de este viaje; en un próximo, la
   * que te dio en los de antes (0: sin marca)
   */
  readonly tip?: number
  /** Lo que es la marca, para quien no la ve: "Propina de este viaje", "Te dio propina 1 vez" */
  readonly tipLabel?: string
  /** Su explosión sale una vez por clave desde que abres la app (por defecto, una por trabajo) */
  readonly boomKey?: string
  readonly size?: 'sm' | 'md'
  readonly className?: string
}

export function RepeatBadge({ target, trips = 0, tip = 0, tipLabel = 'Propina', boomKey, size = 'sm', className = '' }: RepeatBadgeProps) {
  const tipRef = useRef<HTMLSpanElement>(null)
  const tipped = Number.isFinite(tip) && tip > 0 && trips >= 2
  const key = boomKey ?? `${target.kind}:${target.id}`

  useEffect(() => {
    const el = tipRef.current
    if (!tipped || !el || exploded.has(key) || typeof IntersectionObserver === 'undefined') return
    let timer = 0
    let visible = false
    /** Ya tiene su turno para explotar */
    let armed = false
    const boom = () => {
      if (exploded.has(key)) return
      // Algo la tapa (el pantallazo, una hoja): espera a que se cierre
      if (covered(el)) {
        timer = window.setTimeout(boom, COVERED_POLL_MS)
        return
      }
      // Ya no está a la vista (se bajó, o se cerró el pantallazo en otra parte): cuando se vuelva a ver
      if (!visible) {
        armed = false
        return
      }
      // Otra acaba de explotar: una tras otra (se mira al explotar, así una que ya no está no hace esperar a las demás)
      const wait = turnWait()
      if (wait > 0) {
        timer = window.setTimeout(boom, wait)
        return
      }
      lastBoomAt = Date.now()
      observer.disconnect()
      exploded.add(key)
      explodeTip(el, `+${formatCurrency(tip)}`)
      popBadge(el)
    }
    const observer = new IntersectionObserver(
      entries => {
        visible = entries[entries.length - 1]?.isIntersecting ?? false
        if (!visible || armed || exploded.has(key)) return
        armed = true
        timer = window.setTimeout(boom, EXPLODE_AFTER_MS)
      },
      { threshold: 0.9 },
    )
    observer.observe(el)
    return () => {
      observer.disconnect()
      window.clearTimeout(timer)
    }
  }, [tipped, key, tip])

  if (trips < 2) return null
  const upcoming = target.kind === 'upcoming'
  const label = [repeatLabel(trips, upcoming), tipped ? `${tipLabel}: ${formatCurrency(tip)}` : null, 'Toca para ver sus viajes'].filter(Boolean).join(' · ')
  const open = (event: MouseEvent) => {
    // Es el historial, no el trabajo de la tarjeta
    event.stopPropagation()
    event.preventDefault()
    if (tipRef.current) popBadge(tipRef.current)
    navigator.vibrate?.(tipped ? [14, 40, 22] : 12)
    openClientHistory(target)
  }
  return (
    <span
      role="button"
      aria-label={label}
      title={label}
      data-repeat-badge={`${target.kind}:${target.id}`}
      data-trips={trips}
      data-repeat-tip={tipped ? tip : undefined}
      onClick={open}
      className={`-my-1 inline-flex flex-shrink-0 cursor-pointer items-center gap-1 rounded-lg py-1 touch-manipulation active:bg-amber-500/10 ${className}`}
    >
      <RepeatStars count={trips} size={size} labelled={false} />
      {tipped && (
        <span
          ref={tipRef}
          data-tip-mark=""
          className={`inline-flex items-center gap-0.5 rounded-full bg-emerald-500/[0.14] px-1.5 py-px font-bold leading-tight tabular-nums text-emerald-700 ring-1 ring-emerald-500/40 ${size === 'md' ? 'text-[13px]' : 'text-[11px]'}`}
        >
          <Banknote className={size === 'md' ? 'h-3.5 w-3.5' : 'h-3 w-3'} aria-hidden />
          {formatCurrency(tip)}
        </span>
      )}
    </span>
  )
}
