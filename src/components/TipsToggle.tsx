'use client'

import { Banknote } from 'lucide-react'
import { offersDrivingTools } from '@/lib/work-profiles'
import { useProfile } from '@/hooks/useProfile'
import { setTipsView, useTipsView } from '@/hooks/useTipsView'

// Ver lo ganado con o sin la propina. El interruptor va dentro de cada trabajo
// que tiene propina; la elección es una sola para toda la app (Por Pago y Por
// Hora) y los resúmenes la siguen.

/** Si se suma la propina y cómo se llama ("propina cash" para choferes) */
export function useTipsSwitch() {
  const profile = useProfile()
  const withTips = useTipsView() === 'with'
  const drives = !profile || offersDrivingTools(profile.workType)
  return { withTips, noun: drives ? 'propina cash' : 'propina' }
}

interface TipsToggleProps {
  readonly withTips: boolean
  /** "propina cash" para choferes, "propina" para los demás */
  readonly noun: string
}

/** Interruptor "Con / Sin propina cash" para la tarjeta de un trabajo */
export function TipsToggle({ withTips, noun }: TipsToggleProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={withTips}
      onClick={() => setTipsView(withTips ? 'without' : 'with')}
      className={`flex w-full items-center gap-2.5 rounded-lg border px-3 py-2 text-left transition-colors duration-300 touch-manipulation ${withTips ? 'border-emerald-200 bg-emerald-50' : 'border-[rgba(55,53,47,0.12)] bg-white'}`}
    >
      <span className={`flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-md transition-colors duration-300 ${withTips ? 'bg-emerald-500 text-white' : 'bg-[rgba(55,53,47,0.07)] text-[#787774]'}`}>
        <Banknote className="h-4 w-4" />
      </span>
      <span className="min-w-0 flex-1 text-[13px] font-semibold text-[#37352f]">{withTips ? `Con ${noun}` : `Sin ${noun}`}</span>
      {/* Verde = la propina se suma */}
      <span aria-hidden className={`relative h-6 w-10 flex-shrink-0 rounded-full transition-colors duration-300 ${withTips ? 'bg-emerald-500' : 'bg-[rgba(55,53,47,0.2)]'}`}>
        <span className={`absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-white shadow-md transition-transform duration-300 ease-[cubic-bezier(0.34,1.4,0.64,1)] ${withTips ? 'translate-x-4' : ''}`} />
      </span>
    </button>
  )
}
