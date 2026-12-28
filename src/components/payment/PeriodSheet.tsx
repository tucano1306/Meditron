'use client'

import type { ReactNode } from 'react'
import { Briefcase, Loader2 } from 'lucide-react'
import { BottomSheet } from '@/components/ui/BottomSheet'
import { formatCurrency, getMonthName } from '@/lib/utils'
import { formatHM, formatRange } from '@/lib/display'
import { dayName, formatKeyLong } from '@/lib/report-format'
import { addDaysToKey } from '@/lib/companies'
import { isJobCounted, ratePerHour, summarizeJobs, viewTotals, type PaymentJob } from '@/lib/payment-jobs'
import { sumTripExpenses } from '@/lib/trip-expenses'
import { useTipsSwitch } from '../TipsToggle'
import { scopeParam, useFetchData, type JobsResult, type PaymentSummary } from './data'
import { relativeDayLabel } from './shared'
import { JobCard } from './PaymentJobsPanel'
import { countLabel } from '@/lib/pay-companies'

// Lo que hay detrás de las tarjetas Hoy, Semana y Mes: de dónde sale la cifra
// (pagos, propinas y, aparte, los gastos del viaje que no son ganancia) y los
// trabajos de ese período.

/** Hoy, la semana, el mes o un día de la semana (al tocar su barra) */
export type PeriodKind = 'today' | 'week' | 'month' | { readonly day: string }

/** Clave estable de un período (para el key de React) */
export function periodKey(kind: PeriodKind): string {
  return typeof kind === 'string' ? kind : `day:${kind.day}`
}

interface Period {
  readonly start: string
  readonly end: string
  readonly title: string
  readonly subtitle: string
  readonly empty: string
}

function periodOf(kind: PeriodKind, summary: PaymentSummary): Period {
  const today = summary.today.date
  if (kind === 'today' || (typeof kind === 'object' && kind.day === today)) {
    return { start: today, end: today, title: 'Hoy', subtitle: formatKeyLong(today), empty: 'No hay trabajos hoy' }
  }
  if (typeof kind === 'object') {
    const { day } = kind
    return { start: day, end: day, title: relativeDayLabel(day, today, dayName(day)), subtitle: formatKeyLong(day), empty: 'No hay trabajos ese día' }
  }
  if (kind === 'week') {
    const { start, end } = summary.week
    return { start, end, title: 'Semana', subtitle: `${formatRange(start, end)} · lunes a domingo`, empty: 'No hay trabajos esta semana' }
  }
  const start = summary.month.start
  const [year, month] = start.split('-').map(Number)
  const next = month === 12 ? `${year + 1}-01-01` : `${year}-${String(month + 1).padStart(2, '0')}-01`
  const name = getMonthName(month)
  return { start, end: addDaysToKey(next, -1), title: name, subtitle: String(year), empty: `No hay trabajos en ${name.toLowerCase()}` }
}

function Row({ label, hint, children }: { readonly label: string; readonly hint?: string; readonly children: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-3 py-2.5">
      <div className="min-w-0">
        <div className="text-[13px] font-medium text-ink">{label}</div>
        {hint && <div className="text-[11px] leading-snug text-ink-3">{hint}</div>}
      </div>
      <div className="flex-shrink-0 text-[14px] font-semibold tabular-nums text-ink">{children}</div>
    </div>
  )
}

interface PeriodSheetProps {
  readonly kind: PeriodKind
  readonly summary: PaymentSummary
  /** Compañía que se ve (NO_COMPANY = sin compañía); null = todas */
  readonly scope: string | null
  readonly refreshKey: number
  readonly onOpen: (job: PaymentJob) => void
  readonly onClose: () => void
  /** La compañía anota un total por día (como Lyft): se cuentan días, no trabajos */
  readonly perDay?: boolean
}

export function PeriodSheet({ kind, summary, scope, refreshKey, onOpen, onClose, perDay = false }: PeriodSheetProps) {
  const { withTips } = useTipsSwitch()
  const period = periodOf(kind, summary)
  const { data } = useFetchData<JobsResult>(`/api/payment/jobs?from=${period.start}&to=${period.end}${scopeParam(scope)}&r=${refreshKey}`)

  const jobs = data?.jobs ?? []
  const totals = summarizeJobs(jobs)
  // Solo los cerrados cuentan, como en las tarjetas
  const expenses = sumTripExpenses(jobs.filter(isJobCounted))
  const openCount = jobs.length - jobs.filter(isJobCounted).length
  const shown = withTips ? totals.earned : totals.amount
  const rate = ratePerHour(shown, totals.seconds)

  const byDay = new Map<string, PaymentJob[]>()
  for (const job of jobs) byDay.set(job.date, [...(byDay.get(job.date) ?? []), job])
  const days = [...byDay.entries()].sort((a, b) => b[0].localeCompare(a[0]))

  const spentParts = [
    expenses.tolls > 0 && `Tolls ${formatCurrency(expenses.tolls)}`,
    expenses.parking > 0 && `Parking ${formatCurrency(expenses.parking)}`,
    expenses.misc > 0 && `Misceláneos ${formatCurrency(expenses.misc)}`,
  ].filter(Boolean).join(' · ')
  const refundNote = expenses.refunded < expenses.total ? ` · te devuelven ${formatCurrency(expenses.refunded)}` : ''

  return (
    <BottomSheet title={period.title} subtitle={period.subtitle} onClose={onClose} wide>
      {!data ? (
        <div className="flex justify-center py-10"><Loader2 className="h-5 w-5 animate-spin text-ink-3" /></div>
      ) : (
        <div className="space-y-5">
          <section>
            <div className="text-[12px] text-ink-2">{withTips ? 'Ganado con propinas · sin gastos' : 'Pagos sin gastos'}</div>
            <div className="text-[30px] font-bold leading-tight tabular-nums text-ink">{formatCurrency(shown)}</div>
            <div className="text-[12px] text-ink-2 tabular-nums">
              {countLabel(totals.count, perDay)} · {formatHM(totals.seconds)}
              {totals.count > 0 && ` · ${formatCurrency(rate)}/h`}
            </div>

            <div className="mt-3 divide-y divide-ink/[0.08] border-y border-ink/[0.08]">
              <Row label="Pagos" hint="Lo que te pagan por los trabajos">{formatCurrency(totals.amount)}</Row>
              {totals.tips > 0 && <Row label="Propinas">{formatCurrency(totals.tips)}</Row>}
              {expenses.total > 0 && (
                <Row label="Gastos del viaje (no suman)" hint={`${spentParts}${refundNote}`}>
                  <span className="text-ink-3">{formatCurrency(expenses.total)}</span>
                </Row>
              )}
              {totals.pendingCount > 0 && (
                <Row label="Falta por cobrar" hint={`${countLabel(totals.pendingCount, perDay)} · con gastos`}>
                  <span className="text-amber-700">{formatCurrency(totals.pending)}</span>
                </Row>
              )}
            </div>
            {openCount > 0 && (
              <p className="mt-2 text-[12px] text-ink-2">
                {openCount === 1 ? '1 trabajo en curso: entra en la cuenta al cerrarlo.' : `${openCount} trabajos en curso: entran en la cuenta al cerrarlos.`}
              </p>
            )}
          </section>

          {days.length === 0 ? (
            <div className="rounded-xl border border-dashed border-ink/[0.18] px-6 py-8 text-center">
              <Briefcase className="mx-auto h-8 w-8 text-ink/[0.25]" />
              <p className="mt-2 text-[14px] font-semibold text-ink">{period.empty}</p>
            </div>
          ) : (
            <div className="space-y-4">
              {days.map(([date, list]) => {
                const day = summarizeJobs(list)
                return (
                  <section key={date} className="space-y-2">
                    {period.start !== period.end && (
                      <div className="flex items-baseline justify-between gap-2 px-1">
                        <span className="text-[13px] font-bold text-ink">{relativeDayLabel(date, summary.today.date, formatKeyLong(date))}</span>
                        <span className="text-[12px] text-ink-2 tabular-nums">{formatCurrency(withTips ? day.earned : day.amount)} · {day.count}</span>
                      </div>
                    )}
                    {list.map(job => <JobCard key={job.id} job={job} averageRate={viewTotals(summary.month, withTips).rate} onOpen={onOpen} />)}
                  </section>
                )
              })}
              {data.truncated && <p className="text-center text-[12px] text-ink-3">Se muestran los 500 más recientes.</p>}
            </div>
          )}
        </div>
      )}
    </BottomSheet>
  )
}
