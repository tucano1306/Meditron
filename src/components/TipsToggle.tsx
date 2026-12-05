'use client'

import { Banknote } from 'lucide-react'
import { formatCurrency } from '@/lib/utils'
import { offersDrivingTools } from '@/lib/work-profiles'
import { useProfile } from '@/hooks/useProfile'
import { setTipsView, useTipsView } from '@/hooks/useTipsView'

// Ver lo ganado con o sin propinas (Por Pago y Por Hora comparten la elección).

/**
 * Si se suman las propinas, si se muestra el interruptor y cómo se llaman.
 * Los choferes siempre lo ven; los demás, si tienen propinas (o lo dejaron en "sin").
 */
export function useTipsSwitch(hasTips: boolean) {
  const profile = useProfile()
  const withTips = useTipsView() === 'with'
  const drives = !profile || offersDrivingTools(profile.workType)
  return { withTips, show: drives || hasTips || !withTips, noun: drives ? 'propinas cash' : 'propinas' }
}

interface TipsToggleProps {
  readonly withTips: boolean
  /** "propinas cash" para choferes, "propinas" para los demás */
  readonly noun: string
  /** Periodo con el que se comparan las dos cifras */
  readonly period: string
  readonly withAmount: number
  readonly withoutAmount: number
}

/** Interruptor para ver lo ganado con o sin propinas, con las dos cifras a la vista */
export function TipsToggle({ withTips, noun, period, withAmount, withoutAmount }: TipsToggleProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={withTips}
      onClick={() => setTipsView(withTips ? 'without' : 'with')}
      className={`flex w-full items-center gap-3 rounded-xl border px-4 py-3 text-left shadow-sm transition-colors duration-300 touch-manipulation ${withTips ? 'border-emerald-200 bg-emerald-50/60' : 'border-[rgba(55,53,47,0.12)] bg-white'}`}
    >
      <span className={`flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-lg transition-colors duration-300 ${withTips ? 'bg-emerald-500 text-white' : 'bg-[rgba(55,53,47,0.07)] text-[#787774]'}`}>
        <Banknote className="h-[18px] w-[18px]" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[14px] font-semibold text-[#37352f]">
          {withTips ? `Con ${noun}` : `Sin ${noun}`}
        </span>
        <span className="block text-[12px] leading-snug tabular-nums text-[#787774]">
          {period}: con <span className={withTips ? 'font-semibold text-emerald-700' : ''}>{formatCurrency(withAmount)}</span>
          {' · '}sin <span className={withTips ? '' : 'font-semibold text-[#37352f]'}>{formatCurrency(withoutAmount)}</span>
        </span>
      </span>
      {/* El interruptor: verde = se suman las propinas */}
      <span aria-hidden className={`relative h-7 w-12 flex-shrink-0 rounded-full transition-colors duration-300 ${withTips ? 'bg-emerald-500' : 'bg-[rgba(55,53,47,0.2)]'}`}>
        <span className={`absolute left-0.5 top-0.5 h-6 w-6 rounded-full bg-white shadow-md transition-transform duration-300 ease-[cubic-bezier(0.34,1.4,0.64,1)] ${withTips ? 'translate-x-5' : ''}`} />
      </span>
    </button>
  )
}
