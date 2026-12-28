'use client'

import { Banknote, ChevronRight } from 'lucide-react'
import { RepeatStars, repeatLabel } from '@/components/ui/RepeatStars'
import { tipTimesLabel, type HistoryTarget } from '@/lib/client-history'
import { formatCurrency } from '@/lib/utils'
import { openClientHistory } from './open-history'

interface RepeatClientLineProps {
  readonly target: HistoryTarget
  /** Los viajes con el cliente, contando este (menos de 2: no sale nada) */
  readonly trips: number | undefined
  /** En cuántos de ellos te dio propina y cuánto en total */
  readonly tips?: number
  readonly tipTotal?: number
  readonly className?: string
}

// En el detalle de un trabajo o próximo: los viajes con el cliente (contando
// este), lo que te ha dado de propina en ellos y el botón a sus viajes
// (ClientHistorySheet)
export function RepeatClientLine({ target, trips = 0, tips = 0, tipTotal = 0, className = '' }: RepeatClientLineProps) {
  if (trips < 2) return null
  const upcoming = target.kind === 'upcoming'
  return (
    <div className={`space-y-1 ${className}`} data-repeat-line="">
      <p className="flex items-center gap-1.5 text-[12px] font-semibold text-amber-700">
        <RepeatStars count={trips} labelled={false} />
        <span>{repeatLabel(trips, upcoming)}</span>
      </p>
      {tips > 0 && (
        <p className="flex items-center gap-1.5 text-[12px] font-semibold text-emerald-700" data-tip-line="">
          <Banknote className="h-4 w-4" aria-hidden />
          <span>{`${tipTimesLabel(tips)}: ${formatCurrency(tipTotal)}`}</span>
        </p>
      )}
      <button
        type="button"
        onClick={() => openClientHistory(target)}
        className="-ml-1 inline-flex items-center gap-0.5 rounded-lg px-1 py-0.5 text-[13px] font-semibold text-brand touch-manipulation hover:bg-brand/[0.08]"
      >
        Ver sus viajes <ChevronRight className="h-4 w-4" aria-hidden />
      </button>
    </div>
  )
}
