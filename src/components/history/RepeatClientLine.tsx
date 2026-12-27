'use client'

import { Banknote, ChevronRight } from 'lucide-react'
import { RepeatStars, repeatLabel } from '@/components/ui/RepeatStars'
import { tipTimesLabel, type HistoryTarget } from '@/lib/client-history'
import { formatCurrency } from '@/lib/utils'
import { openClientHistory } from './open-history'

interface RepeatClientLineProps {
  readonly target: HistoryTarget
  /** Las veces que lo llevaste antes (0: no sale nada) */
  readonly repeats: number | undefined
  readonly tips?: number
  readonly tipTotal?: number
  readonly className?: string
}

// En el detalle de un trabajo o próximo: las veces que llevaste al cliente, lo
// que te ha dado de propina y el botón a sus viajes de antes (ClientHistorySheet)
export function RepeatClientLine({ target, repeats = 0, tips = 0, tipTotal = 0, className = '' }: RepeatClientLineProps) {
  if (repeats < 1) return null
  return (
    <div className={`space-y-1 ${className}`} data-repeat-line="">
      <p className="flex items-center gap-1.5 text-[12px] font-semibold text-amber-700">
        <RepeatStars count={repeats} labelled={false} />
        <span>{repeatLabel(repeats)}</span>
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
