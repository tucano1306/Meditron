'use client'

import { useState, type ReactNode } from 'react'
import { CalendarDays, Check, ChevronRight, Clock, Hourglass, TrendingUp, X } from 'lucide-react'
import { formatCurrency, getMonthName } from '@/lib/utils'
import { formatHM } from '@/lib/display'
import { formatKeyShort } from '@/lib/report-format'
import { ratePerHour, viewTotals, type JobTotals } from '@/lib/payment-jobs'
import { useTipsSwitch } from '../TipsToggle'
import type { PaymentSummary } from './data'
import type { PeriodKind } from './PeriodSheet'
import { relativeDayLabel } from './shared'
import { countLabel } from '@/lib/pay-companies'

// Arriba de Por Pago: el mes en grande sobre el degradado de marca, la semana
// con sus barras por día, y Hoy y Por cobrar en tarjetas. Cada una abre su detalle.

const DAY_LETTERS = ['L', 'M', 'X', 'J', 'V', 'S', 'D']
/** Las mismas letras en inglés: la app en inglés las usa (data-en) */
const DAY_LETTERS_EN = ['M', 'T', 'W', 'T', 'F', 'S', 'S']
const NOTE = 'Pagos sin gastos'

/** Barras de lunes a domingo sobre el degradado; tocar una la elige (otra vez, la suelta) */
export function WeekBars({ days, today, selected, onSelect }: {
  readonly days: readonly { date: string; value: number }[]
  readonly today: string
  readonly selected: string | null
  readonly onSelect: (date: string | null) => void
}) {
  const max = Math.max(1, ...days.map(day => day.value))
  return (
    <div className="mt-3 flex items-end gap-1.5">
      {days.map((day, i) => {
        const isToday = day.date === today
        const isSelected = day.date === selected
        let fill = isToday ? 'bg-white' : 'bg-white/55'
        if (selected) fill = isSelected ? 'bg-white' : 'bg-white/35'
        return (
          <button
            key={day.date}
            type="button"
            onClick={() => onSelect(isSelected ? null : day.date)}
            aria-pressed={isSelected}
            aria-label={`${formatKeyShort(day.date)}: ${formatCurrency(day.value)}`}
            className="flex flex-1 flex-col items-center gap-1 touch-manipulation"
          >
            <div className={`flex h-12 w-full items-end overflow-hidden rounded-md bg-white/[0.14] ${isSelected ? 'ring-2 ring-white' : ''}`}>
              <div
                className={`w-full rounded-md transition-[height] duration-700 ${fill}`}
                style={{ height: `${day.value > 0 ? Math.max(6, (day.value / max) * 100) : 0}%` }}
              />
            </div>
            <span data-en={DAY_LETTERS_EN[i]} className={`text-[10px] leading-none ${isToday || isSelected ? 'font-bold text-white' : 'text-white/65'}`}>{DAY_LETTERS[i]}</span>
          </button>
        )
      })}
    </div>
  )
}

function StatCard({ icon, tint, label, note, children, onClick }: {
  readonly icon: ReactNode
  /** Fondo y color del ícono */
  readonly tint: string
  readonly label: string
  /** Debajo del título: qué cuenta la cifra */
  readonly note: string
  readonly children: ReactNode
  readonly onClick: () => void
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="group flex flex-col rounded-2xl border border-ink/[0.06] bg-white p-4 text-left shadow-sm transition-[transform,box-shadow] duration-200 hover:-translate-y-0.5 hover:shadow-md touch-manipulation"
    >
      <div className="flex w-full items-center justify-between">
        <span className={`flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-full ${tint}`}>{icon}</span>
        <ChevronRight className="h-4 w-4 flex-shrink-0 text-ink-4 transition-transform group-hover:translate-x-0.5" />
      </div>
      <div className="mt-2 text-[12px] font-bold uppercase tracking-wide text-ink">{label}</div>
      <div className="text-[10px] leading-tight text-ink-3">{note}</div>
      <div className="mt-2 w-full">{children}</div>
    </button>
  )
}

export function Sub({ children, light = false }: { readonly children: ReactNode; readonly light?: boolean }) {
  return <div className={`mt-1 truncate text-[11px] tabular-nums ${light ? 'text-white/75' : 'text-ink-2'}`}>{children}</div>
}

interface PaymentSummaryCardsProps {
  readonly summary: PaymentSummary
  readonly onPendingClick: () => void
  /** Abre lo que hay detrás de Hoy, Semana o el Mes */
  readonly onPeriodClick: (kind: PeriodKind) => void
  /** Las tarjetas Hoy y Por cobrar (solo en Trabajos) */
  readonly showStats?: boolean
  /** La compañía anota un total por día (como Lyft): se cuentan días, no trabajos */
  readonly perDay?: boolean
}

export function PaymentSummaryCards({ summary, onPendingClick, onPeriodClick, showStats = true, perDay = false }: PaymentSummaryCardsProps) {
  const { today, week, month, pending, weekDays } = summary
  // Con o sin propinas lo elige el interruptor de cada trabajo
  const { withTips } = useTipsSwitch()

  // Lo ganado con propinas (pago + propinas) o solo el pago
  const shown = (t: JobTotals) => viewTotals(t, withTips).earned
  const rateOf = (t: JobTotals) => viewTotals(t, withTips).rate
  const dayValue = (d: { earned: number; tips: number }) => (withTips ? d.earned : Math.max(0, d.earned - d.tips))
  /** La otra cifra, para comparar */
  const tipsLine = (t: JobTotals) => (withTips ? `Propinas ${formatCurrency(t.tips)}` : `Con propinas ${formatCurrency(t.earned)}`)

  // Día de la semana elegido en las barras (null = toda la semana)
  const [dayKey, setDayKey] = useState<string | null>(null)
  const selected = weekDays.find(day => day.date === dayKey) ?? null
  const openWeek = () => onPeriodClick(selected ? { day: selected.date } : 'week')

  const monthName = getMonthName(Number(month.start.slice(5, 7)))

  return (
    <div className="space-y-3">
      {/* El mes y la semana sobre el degradado */}
      <section className="card-night relative overflow-hidden rounded-3xl p-5">
        <button type="button" onClick={() => onPeriodClick('month')} className="group block w-full text-left touch-manipulation">
          <div className="flex items-center gap-2 text-[12px] font-semibold uppercase tracking-wider text-white/80">
            <span className="flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-full bg-white/20"><TrendingUp className="h-3.5 w-3.5" /></span>
            <span className="min-w-0 truncate">{monthName} · {NOTE}</span>
            <ChevronRight className="ml-auto h-4 w-4 flex-shrink-0 text-white/70 transition-transform group-hover:translate-x-0.5" />
          </div>
          <div className="mt-3 text-[40px] font-extrabold leading-none tracking-tight tabular-nums sm:text-[46px]">{formatCurrency(shown(month))}</div>
          <Sub light>{countLabel(month.count, perDay)} · {formatHM(month.seconds)}</Sub>
          <Sub light>{month.tips > 0 ? tipsLine(month) : month.count > 0 ? `${formatCurrency(rateOf(month))}/h` : perDay ? 'Sin días anotados aún' : 'Sin trabajos aún'}</Sub>
        </button>

        <div className="mt-4 rounded-2xl bg-white/[0.12] p-3 ring-1 ring-white/20">
          <div className="flex items-center justify-between gap-2">
            <button type="button" onClick={openWeek} className="flex min-w-0 items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-white/75 touch-manipulation">
              <CalendarDays className="h-3.5 w-3.5 flex-shrink-0" /> <span className="truncate">{selected ? relativeDayLabel(selected.date, today.date, formatKeyShort(selected.date)) : 'Esta semana'}</span>
            </button>
            {selected && (
              <button
                type="button"
                onClick={() => setDayKey(null)}
                className="flex flex-shrink-0 items-center gap-1 rounded-full bg-white/20 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-white transition-colors hover:bg-white/30 touch-manipulation"
              >
                <X className="h-3 w-3" /> Semana
              </button>
            )}
          </div>
          <button type="button" onClick={openWeek} className="flex w-full items-end justify-between gap-2 text-left touch-manipulation">
            <div className="min-w-0 text-[22px] font-bold leading-tight tabular-nums">{formatCurrency(selected ? dayValue(selected) : shown(week))}</div>
            {selected ? (
              <div className="flex-shrink-0 text-right">
                <Sub light>{perDay ? (selected.count > 0 ? formatHM(selected.seconds) : 'Sin anotar') : `${countLabel(selected.count, false)} · ${formatHM(selected.seconds)}`}</Sub>
                {selected.tips > 0 && <Sub light>{withTips ? `Propinas ${formatCurrency(selected.tips)}` : `Con propinas ${formatCurrency(selected.earned)}`}</Sub>}
                {selected.tips === 0 && selected.count > 0 && <Sub light>{formatCurrency(ratePerHour(dayValue(selected), selected.seconds))}/h</Sub>}
              </div>
            ) : (
              <div className="flex-shrink-0 text-right">
                <Sub light>{countLabel(week.count, perDay)} · {week.count > 0 ? `${formatCurrency(rateOf(week))}/h` : '—'}</Sub>
                {week.tips > 0 && <Sub light>{tipsLine(week)}</Sub>}
              </div>
            )}
          </button>
          {/* Lo ganado cada día de la semana (lunes a domingo); al tocar uno se ve ese día */}
          <WeekBars
            days={weekDays.map(day => ({ date: day.date, value: dayValue(day) }))}
            today={today.date}
            selected={selected?.date ?? null}
            onSelect={setDayKey}
          />
        </div>
      </section>

      {showStats && (
      <div className="grid grid-cols-2 gap-3">
        <StatCard icon={<Clock className="h-4 w-4 text-sky-600" />} tint="bg-sky-100" label="Hoy" note={NOTE} onClick={() => onPeriodClick('today')}>
          <div className="text-[24px] font-extrabold leading-tight tracking-tight tabular-nums text-ink">{formatCurrency(shown(today))}</div>
          <Sub>{perDay ? (today.count > 0 ? formatHM(today.seconds) : 'Sin anotar') : `${countLabel(today.count, false)} · ${formatHM(today.seconds)}`}</Sub>
          {today.count > 0 && <Sub>{formatCurrency(rateOf(today))}/h</Sub>}
          {today.tips > 0 && <Sub>{tipsLine(today)}</Sub>}
        </StatCard>

        <StatCard
          icon={pending.count > 0 ? <Hourglass className="h-4 w-4 text-amber-600" /> : <Check className="h-4 w-4 text-emerald-600" />}
          tint={pending.count > 0 ? 'bg-amber-100' : 'bg-emerald-100'}
          label="Por cobrar"
          note="Con gastos adicionales"
          onClick={onPendingClick}
        >
          <div className={`text-[24px] font-extrabold leading-tight tracking-tight tabular-nums ${pending.count > 0 ? 'text-amber-600' : 'text-emerald-600'}`}>
            {formatCurrency(pending.pending)}
          </div>
          <Sub>{pending.count > 0 ? countLabel(pending.count, perDay) : 'Todo cobrado'}</Sub>
          {pending.oldestDate && <Sub>Desde {formatKeyShort(pending.oldestDate)}</Sub>}
        </StatCard>
      </div>
      )}
    </div>
  )
}
