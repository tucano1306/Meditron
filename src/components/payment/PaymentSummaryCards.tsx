'use client'

import type { ReactNode } from 'react'
import { CalendarDays, Check, Clock, Hourglass, TrendingUp } from 'lucide-react'
import { formatCurrency, getMonthName } from '@/lib/utils'
import { formatHM } from '@/lib/display'
import { formatKeyShort } from '@/lib/report-format'
import { ratePerHour, type JobTotals } from '@/lib/payment-jobs'
import { offersDrivingTools } from '@/lib/work-profiles'
import { useProfile } from '@/hooks/useProfile'
import { setTipsView, useTipsView, type TipsView } from '@/hooks/useTipsView'
import { Segmented } from '../fare/shared'
import type { PaymentSummary } from './data'
import { PAY_ACCENT } from './shared'

const DAY_LETTERS = ['L', 'M', 'X', 'J', 'V', 'S', 'D']

const TIPS_OPTIONS: readonly { value: TipsView; label: string }[] = [
  { value: 'with', label: 'Con propinas' },
  { value: 'without', label: 'Sin propinas' },
]

function Card({ icon, tint, label, children, onClick }: { readonly icon: ReactNode; readonly tint: string; readonly label: string; readonly children: ReactNode; readonly onClick?: () => void }) {
  const body = (
    <>
      <div className="mb-2.5 flex items-center gap-1.5 text-[#787774]">
        <span className={`rounded-lg p-1.5 ${tint}`}>{icon}</span>
        <span className="truncate text-[12px] font-medium uppercase tracking-wide">{label}</span>
      </div>
      {children}
    </>
  )
  const className = 'rounded-xl border border-[rgba(55,53,47,0.09)] bg-white px-4 py-4 text-left shadow-sm transition-[transform,box-shadow] duration-200 hover:-translate-y-0.5 hover:shadow-md'
  return onClick ? (
    <button type="button" onClick={onClick} className={`${className} touch-manipulation`}>{body}</button>
  ) : (
    <div className={className}>{body}</div>
  )
}

function Sub({ children }: { readonly children: ReactNode }) {
  return <div className="mt-1 truncate text-[11px] text-[#787774] tabular-nums">{children}</div>
}

interface PaymentSummaryCardsProps {
  readonly summary: PaymentSummary
  readonly onPendingClick: () => void
}

export function PaymentSummaryCards({ summary, onPendingClick }: PaymentSummaryCardsProps) {
  const { today, week, month, pending, weekDays } = summary
  const profile = useProfile()
  const view = useTipsView()
  const withTips = view === 'with'

  // Lo ganado con propinas (pago + propinas) o solo el pago
  const shown = (t: JobTotals) => (withTips ? t.earned : t.amount)
  const rateOf = (t: JobTotals) => (withTips ? t.rate : ratePerHour(t.amount, t.seconds))
  const dayValue = (d: { earned: number; tips: number }) => (withTips ? d.earned : Math.max(0, d.earned - d.tips))
  /** La otra cifra, para comparar */
  const tipsLine = (t: JobTotals) => (withTips ? `Propinas ${formatCurrency(t.tips)}` : `Con propinas ${formatCurrency(t.earned)}`)

  const maxDay = Math.max(1, ...weekDays.map(dayValue))
  const hasTips = today.tips > 0 || week.tips > 0 || month.tips > 0
  // Los choferes siempre lo ven; los demás, si tienen propinas (o lo dejaron en "sin")
  const showSwitch = !profile || offersDrivingTools(profile.workType) || hasTips || !withTips

  return (
    <div className="space-y-2">
      {showSwitch && (
        <div className="flex justify-end">
          <div className="w-full max-w-[260px]">
            <Segmented label="Ver lo ganado" value={view} options={TIPS_OPTIONS} onChange={setTipsView} />
          </div>
        </div>
      )}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Card icon={<Clock className="h-3.5 w-3.5 text-blue-500" />} tint="bg-blue-50" label="Hoy">
          <div className="text-[22px] font-bold leading-tight tabular-nums text-[#37352f] sm:text-[26px]">{formatCurrency(shown(today))}</div>
          <Sub>{today.count} {today.count === 1 ? 'trabajo' : 'trabajos'} · {formatHM(today.seconds)}</Sub>
          {today.count > 0 && <Sub>{formatCurrency(rateOf(today))}/h</Sub>}
          {today.tips > 0 && <Sub>{tipsLine(today)}</Sub>}
        </Card>

        <Card icon={<CalendarDays className="h-3.5 w-3.5 text-emerald-500" />} tint="bg-emerald-50" label="Semana">
          <div className="text-[22px] font-bold leading-tight tabular-nums text-[#37352f] sm:text-[26px]">{formatCurrency(shown(week))}</div>
          {/* Lo ganado cada día de la semana (lunes a domingo) */}
          <div className="mt-2 flex h-7 items-end gap-1" aria-hidden>
            {weekDays.map((day, i) => (
              <div key={day.date} className="flex flex-1 flex-col items-center gap-0.5" title={`${formatKeyShort(day.date)}: ${formatCurrency(dayValue(day))}`}>
                <div className="flex h-5 w-full items-end overflow-hidden rounded-sm bg-[rgba(55,53,47,0.06)]">
                  <div className="w-full rounded-sm transition-[height] duration-500" style={{ height: `${(dayValue(day) / maxDay) * 100}%`, backgroundColor: day.date === today.date ? PAY_ACCENT : `${PAY_ACCENT}80` }} />
                </div>
                <span className={`text-[8px] leading-none ${day.date === today.date ? 'font-bold text-[#37352f]' : 'text-[#b4b4b0]'}`}>{DAY_LETTERS[i]}</span>
              </div>
            ))}
          </div>
          <Sub>{week.count} trabajos · {week.count > 0 ? `${formatCurrency(rateOf(week))}/h` : '—'}</Sub>
          {week.tips > 0 && <Sub>{tipsLine(week)}</Sub>}
        </Card>

        <Card icon={<TrendingUp className="h-3.5 w-3.5 text-purple-500" />} tint="bg-purple-50" label={getMonthName(Number(month.start.slice(5, 7)))}>
          <div className="text-[22px] font-bold leading-tight tabular-nums text-[#37352f] sm:text-[26px]">{formatCurrency(shown(month))}</div>
          <Sub>{month.count} trabajos · {formatHM(month.seconds)}</Sub>
          <Sub>{month.tips > 0 ? tipsLine(month) : month.count > 0 ? `${formatCurrency(rateOf(month))}/h` : 'Sin trabajos aún'}</Sub>
        </Card>

        <Card
          icon={pending.count > 0 ? <Hourglass className="h-3.5 w-3.5 text-amber-600" /> : <Check className="h-3.5 w-3.5 text-emerald-600" />}
          tint={pending.count > 0 ? 'bg-amber-50' : 'bg-emerald-50'}
          label="Por cobrar"
          onClick={onPendingClick}
        >
          <div className={`text-[22px] font-bold leading-tight tabular-nums sm:text-[26px] ${pending.count > 0 ? 'text-amber-700' : 'text-emerald-700'}`}>
            {formatCurrency(pending.total)}
          </div>
          <Sub>{pending.count > 0 ? `${pending.count} ${pending.count === 1 ? 'trabajo' : 'trabajos'}` : 'Todo cobrado'}</Sub>
          {pending.oldestDate && <Sub>Desde {formatKeyShort(pending.oldestDate)}</Sub>}
        </Card>
      </div>
    </div>
  )
}
