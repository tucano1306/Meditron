'use client'

import { useState } from 'react'
import { CalendarDays, Hourglass, X } from 'lucide-react'
import { formatCurrency } from '@/lib/utils'
import { formatKeyShort } from '@/lib/report-format'
import { summarizeOwed } from '@/lib/collect-summary'
import { jobOwed, type PaymentJob } from '@/lib/payment-jobs'
import { relativeDayLabel } from './shared'
import { Sub, WeekBars } from './PaymentSummaryCards'
import { countLabel } from '@/lib/pay-companies'

// Arriba de Por Pago cuando se ve Cobros: lo que te deben con gastos (pago +
// tolls, parking y misceláneos), y lo de esta semana con sus barras por día.

interface CollectSummaryCardProps {
  /** Trabajos por cobrar que ya cuentan (cerrados); null mientras llegan */
  readonly jobs: PaymentJob[] | null
  /** Días de la semana (lunes a domingo), como en la tarjeta de Trabajos */
  readonly weekDates: readonly string[]
  readonly today: string
  /** La compañía anota un total por día (como Lyft): se cuentan días, no trabajos */
  readonly perDay?: boolean
}

export function CollectSummaryCard({ jobs, weekDates, today, perDay = false }: CollectSummaryCardProps) {
  const [dayKey, setDayKey] = useState<string | null>(null)
  const plural = (n: number) => countLabel(n, perDay)

  if (!jobs) return <div className="h-[232px] animate-pulse rounded-3xl bg-brand/[0.15]" />

  const owed = summarizeOwed(jobs, today)
  const days = weekDates.map(date => {
    const list = jobs.filter(job => job.date === date)
    return { date, value: list.reduce((sum, job) => sum + jobOwed(job), 0), count: list.length }
  })
  const week = days.reduce((acc, day) => ({ value: acc.value + day.value, count: acc.count + day.count }), { value: 0, count: 0 })
  const selected = days.find(day => day.date === dayKey) ?? null
  const shown = selected ?? week

  return (
    <section className="card-night relative overflow-hidden rounded-3xl p-5">
      <div className="flex items-center gap-2 text-[12px] font-semibold uppercase tracking-wider text-white/80">
        <span className="flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-full bg-white/20"><Hourglass className="h-3.5 w-3.5" /></span>
        <span className="min-w-0 truncate">Por cobrar · con gastos</span>
      </div>
      <div className="mt-3 text-[40px] font-extrabold leading-none tracking-tight tabular-nums sm:text-[46px]">{formatCurrency(owed.total)}</div>
      {owed.count > 0 ? (
        <>
          <Sub light>
            {plural(owed.count)}
            {owed.oldest && ` · el más antiguo es del ${formatKeyShort(owed.oldest)}${owed.oldestDays > 0 ? ` (hace ${owed.oldestDays} días)` : ''}`}
          </Sub>
          {owed.extras > 0 && <Sub light>Incluye {formatCurrency(owed.extras)} de tolls, parking y misceláneos</Sub>}
          {owed.upcoming > 0 && <Sub light>{formatCurrency(owed.upcoming)} son de periodos que aún no cierran</Sub>}
        </>
      ) : (
        <Sub light>Todo cobrado</Sub>
      )}

      <div className="mt-4 rounded-2xl bg-white/[0.12] p-3 ring-1 ring-white/20">
        <div className="flex items-center justify-between gap-2">
          <span className="flex min-w-0 items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-white/75">
            <CalendarDays className="h-3.5 w-3.5 flex-shrink-0" />
            <span className="truncate">{selected ? relativeDayLabel(selected.date, today, formatKeyShort(selected.date)) : 'Por cobrar de esta semana'}</span>
          </span>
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
        <div className="flex items-end justify-between gap-2">
          <div className="min-w-0 text-[22px] font-bold leading-tight tabular-nums">{formatCurrency(shown.value)}</div>
          <Sub light>{shown.count > 0 ? plural(shown.count) : 'Nada por cobrar'}</Sub>
        </div>
        <WeekBars days={days} today={today} selected={dayKey} onSelect={setDayKey} />
      </div>
    </section>
  )
}
