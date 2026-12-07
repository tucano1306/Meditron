'use client'

import type { ReactNode } from 'react'
import { Briefcase, Loader2 } from 'lucide-react'
import { BottomSheet } from '@/components/ui/BottomSheet'
import { formatCurrency, getMonthName } from '@/lib/utils'
import { formatHM, formatRange } from '@/lib/display'
import { formatKeyLong } from '@/lib/report-format'
import { addDaysToKey } from '@/lib/companies'
import { isJobCounted, ratePerHour, summarizeJobs, viewTotals, type PaymentJob } from '@/lib/payment-jobs'
import { sumTripExpenses } from '@/lib/trip-expenses'
import { useTipsSwitch } from '../TipsToggle'
import { scopeParam, useFetchData, type JobsResult, type PaymentSummary } from './data'
import { relativeDayLabel } from './shared'
import { JobCard } from './PaymentJobsPanel'

// Lo que hay detrás de las tarjetas Hoy, Semana y Mes: de dónde sale la cifra
// (pagos, propinas y, aparte, los gastos del viaje que no son ganancia) y los
// trabajos de ese período.

export type PeriodKind = 'today' | 'week' | 'month'

interface Period {
  readonly start: string
  readonly end: string
  readonly title: string
  readonly subtitle: string
  readonly empty: string
}

function periodOf(kind: PeriodKind, summary: PaymentSummary): Period {
  if (kind === 'today') {
    const day = summary.today.date
    return { start: day, end: day, title: 'Hoy', subtitle: formatKeyLong(day), empty: 'No hay trabajos hoy' }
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
        <div className="text-[13px] font-medium text-[#37352f]">{label}</div>
        {hint && <div className="text-[11px] leading-snug text-[#9b9a97]">{hint}</div>}
      </div>
      <div className="flex-shrink-0 text-[14px] font-semibold tabular-nums text-[#37352f]">{children}</div>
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
}

export function PeriodSheet({ kind, summary, scope, refreshKey, onOpen, onClose }: PeriodSheetProps) {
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
        <div className="flex justify-center py-10"><Loader2 className="h-5 w-5 animate-spin text-[#9b9a97]" /></div>
      ) : (
        <div className="space-y-5">
          <section>
            <div className="text-[12px] text-[#787774]">{withTips ? 'Ganado con propinas · sin gastos' : 'Pagos sin gastos'}</div>
            <div className="text-[30px] font-bold leading-tight tabular-nums text-[#37352f]">{formatCurrency(shown)}</div>
            <div className="text-[12px] text-[#787774] tabular-nums">
              {totals.count} {totals.count === 1 ? 'trabajo' : 'trabajos'} · {formatHM(totals.seconds)}
              {totals.count > 0 && ` · ${formatCurrency(rate)}/h`}
            </div>

            <div className="mt-3 divide-y divide-[rgba(55,53,47,0.08)] border-y border-[rgba(55,53,47,0.08)]">
              <Row label="Pagos" hint="Lo que te pagan por los trabajos">{formatCurrency(totals.amount)}</Row>
              {totals.tips > 0 && <Row label="Propinas">{formatCurrency(totals.tips)}</Row>}
              {expenses.total > 0 && (
                <Row label="Gastos del viaje (no suman)" hint={`${spentParts}${refundNote}`}>
                  <span className="text-[#9b9a97]">{formatCurrency(expenses.total)}</span>
                </Row>
              )}
              {totals.pendingCount > 0 && (
                <Row label="Falta por cobrar" hint={`${totals.pendingCount} ${totals.pendingCount === 1 ? 'trabajo' : 'trabajos'} · con gastos`}>
                  <span className="text-amber-700">{formatCurrency(totals.pending)}</span>
                </Row>
              )}
            </div>
            {openCount > 0 && (
              <p className="mt-2 text-[12px] text-[#787774]">
                {openCount === 1 ? '1 trabajo en curso: entra en la cuenta al cerrarlo.' : `${openCount} trabajos en curso: entran en la cuenta al cerrarlos.`}
              </p>
            )}
          </section>

          {days.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[rgba(55,53,47,0.18)] px-6 py-8 text-center">
              <Briefcase className="mx-auto h-8 w-8 text-[rgba(55,53,47,0.25)]" />
              <p className="mt-2 text-[14px] font-semibold text-[#37352f]">{period.empty}</p>
            </div>
          ) : (
            <div className="space-y-4">
              {days.map(([date, list]) => {
                const day = summarizeJobs(list)
                return (
                  <section key={date} className="space-y-2">
                    {kind !== 'today' && (
                      <div className="flex items-baseline justify-between gap-2 px-1">
                        <span className="text-[13px] font-bold text-[#37352f]">{relativeDayLabel(date, summary.today.date, formatKeyLong(date))}</span>
                        <span className="text-[12px] text-[#787774] tabular-nums">{formatCurrency(withTips ? day.earned : day.amount)} · {day.count}</span>
                      </div>
                    )}
                    {list.map(job => <JobCard key={job.id} job={job} averageRate={viewTotals(summary.month, withTips).rate} onOpen={onOpen} />)}
                  </section>
                )
              })}
              {data.truncated && <p className="text-center text-[12px] text-[#9b9a97]">Se muestran los 500 más recientes.</p>}
            </div>
          )}
        </div>
      )}
    </BottomSheet>
  )
}
