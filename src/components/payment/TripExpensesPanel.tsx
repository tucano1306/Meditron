'use client'

import { useState, type ReactNode } from 'react'
import { Receipt, Route, SquareParking } from 'lucide-react'
import { fuelRange, type FuelPeriod } from '@/lib/fuel'
import { JOB_EXTRAS, jobTitle, type JobExtraKey, type PaymentJob } from '@/lib/payment-jobs'
import { sumTripExpenses, tripExpensesFor, tripExpenseTotal, type TripExpenseSummary, type TripExpenseTotals } from '@/lib/trip-expenses'
import { formatKeyShort } from '@/lib/report-format'
import { formatCurrency, getFloridaDateString } from '@/lib/utils'
import { PeriodPicker } from '../PeriodPicker'
import { useFetchData } from './data'
import { jobsLabel, PeriodTile } from './PeriodTile'
import { relativeDayLabel } from './shared'

// Gastos del viaje: lo que anotaste en tolls, parking y misceláneos en cada
// trabajo, por día, semana (lunes a domingo) o mes, y cuánto te devuelven.
// Tocar un trabajo lo abre para corregirlo.

interface ExpensesData {
  summary: TripExpenseSummary
  period: FuelPeriod
  start: string
  end: string
  today: string
  jobs: PaymentJob[]
  totals: TripExpenseTotals
}

const ICONS: Record<JobExtraKey, ReactNode> = {
  tolls: <Route className="h-4 w-4" />,
  parking: <SquareParking className="h-4 w-4" />,
  misc: <Receipt className="h-4 w-4" />,
}

function Tile({ label, totals, active, onClick }: {
  readonly label: string
  readonly totals: TripExpenseTotals | undefined
  readonly active: boolean
  readonly onClick: () => void
}) {
  return (
    <PeriodTile
      label={label}
      value={totals ? formatCurrency(totals.total) : '—'}
      detail={totals ? (totals.jobs > 0 ? jobsLabel(totals.jobs) : 'Nada') : '…'}
      active={active}
      onClick={onClick}
    />
  )
}

/** Cuánto de lo gastado te devuelven las compañías */
function RefundNote({ totals }: { readonly totals: TripExpenseTotals }) {
  if (totals.total <= 0) return null
  const out = Math.round((totals.total - totals.refunded) * 100) / 100
  if (out <= 0) return <p className="text-[12px] text-emerald-700">Te los devuelven en el pago de cada trabajo.</p>
  if (totals.refunded <= 0) return <p className="text-[12px] text-[#787774]">Ninguna compañía te los devuelve: salen de tu bolsillo.</p>
  return (
    <p className="text-[12px] text-[#787774]">
      Te devuelven <b className="text-emerald-700">{formatCurrency(totals.refunded)}</b>; pones tú <b className="text-[#37352f]">{formatCurrency(out)}</b>.
    </p>
  )
}

/**
 * Tolls, parking y misceláneos del periodo, y el total. Tocar uno deja solo
 * ese gasto (total, lo que te devuelven y la lista); tocarlo otra vez, todos.
 */
function Breakdown({ totals, jobs, only, onOnly }: {
  readonly totals: TripExpenseTotals
  readonly jobs: readonly PaymentJob[]
  readonly only: JobExtraKey | null
  readonly onOnly: (key: JobExtraKey | null) => void
}) {
  const shown = only ? sumTripExpenses(jobs, only) : totals
  const onlyLabel = JOB_EXTRAS.find(({ key }) => key === only)?.label
  return (
    <div className="space-y-2">
      <div className="grid grid-cols-3 gap-1 rounded-xl bg-[rgba(55,53,47,0.04)] p-1 text-center" role="group" aria-label="Ver un solo gasto">
        {JOB_EXTRAS.map(({ key, label }) => {
          const active = only === key
          return (
            <button
              key={key}
              type="button"
              aria-pressed={active}
              onClick={() => onOnly(active ? null : key)}
              className={`min-w-0 rounded-lg px-1 py-1.5 transition-[background-color,box-shadow,transform] touch-manipulation active:scale-[0.97] ${active ? 'bg-white shadow-sm ring-1 ring-[rgba(55,53,47,0.16)]' : 'hover:bg-[rgba(55,53,47,0.05)]'}`}
            >
              <span className={`flex items-center justify-center gap-1 text-[10px] font-semibold uppercase tracking-wide ${active ? 'text-[#37352f]' : 'text-[#9b9a97]'}`}>
                {ICONS[key]}
                <span className="truncate">{label}</span>
              </span>
              <span className={`mt-0.5 block truncate text-[16px] font-bold tabular-nums ${totals[key] > 0 ? 'text-[#37352f]' : 'text-[#b4b4b0]'}`}>{formatCurrency(totals[key])}</span>
            </button>
          )
        })}
      </div>
      <div className="flex items-baseline justify-between gap-2 px-1">
        <span className="min-w-0 text-[13px] text-[#787774]">
          {onlyLabel ? `Solo ${onlyLabel.toLowerCase()}` : 'Total'}{shown.jobs > 0 ? ` · ${jobsLabel(shown.jobs)}` : ''}
          {only && (
            <button type="button" onClick={() => onOnly(null)} className="ml-2 font-semibold text-[#2e75cc] hover:underline">
              Ver todos
            </button>
          )}
        </span>
        <span className="text-[18px] font-bold tabular-nums text-[#37352f]">{formatCurrency(shown.total)}</span>
      </div>
      <div className="px-1"><RefundNote totals={shown} /></div>
    </div>
  )
}

function groupByDay(jobs: readonly PaymentJob[], only: JobExtraKey | null): { date: string; total: number; jobs: PaymentJob[] }[] {
  const days = new Map<string, PaymentJob[]>()
  for (const job of jobs) {
    if (tripExpenseTotal(job, only) > 0) days.set(job.date, [...(days.get(job.date) ?? []), job])
  }
  return [...days.entries()].map(([date, list]) => ({
    date,
    jobs: list,
    total: Math.round(list.reduce((sum, job) => sum + tripExpenseTotal(job, only), 0) * 100) / 100,
  }))
}

function JobRow({ job, only, onOpen }: { readonly job: PaymentJob; readonly only: JobExtraKey | null; readonly onOpen: (job: PaymentJob) => void }) {
  const spent = tripExpensesFor(job, only)
  const parts = JOB_EXTRAS.filter(({ key }) => spent[key] > 0).map(({ key, label }) => `${label} ${formatCurrency(spent[key])}`)
  return (
    <button type="button" onClick={() => onOpen(job)} className="flex w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-[rgba(55,53,47,0.03)] touch-manipulation">
      <span className="h-2.5 w-2.5 flex-shrink-0 rounded-full" style={{ backgroundColor: job.company?.color ?? '#9b9a97' }} aria-hidden />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[14px] font-semibold text-[#37352f]">{jobTitle(job)}</span>
        <span className="block truncate text-[12px] tabular-nums text-[#787774]">{parts.join(' · ')}</span>
      </span>
      <span className="flex-shrink-0 text-[15px] font-bold tabular-nums text-[#37352f]">{formatCurrency(tripExpenseTotal(job, only))}</span>
    </button>
  )
}

interface TripExpensesPanelProps {
  /** Cambia cuando se guarda un trabajo: se vuelve a pedir */
  readonly refreshKey: number
  readonly onOpen: (job: PaymentJob) => void
}

export function TripExpensesPanel({ refreshKey, onOpen }: TripExpensesPanelProps) {
  const today = getFloridaDateString()
  const [period, setPeriod] = useState<FuelPeriod>('month')
  /** Un día dentro del periodo que se ve (null: el periodo de hoy) */
  const [day, setDay] = useState<string | null>(null)
  const anchor = day ?? today
  /** Solo un gasto (tocando Tolls, Parking o Misceláneos); null = todos */
  const [only, setOnly] = useState<JobExtraKey | null>(null)
  const { data, loading } = useFetchData<ExpensesData>(`/api/payment/expenses?r=${refreshKey}&period=${period}&date=${anchor}`)
  const range = fuelRange(period, anchor)
  const isCurrent = range.start <= today && today <= range.end
  const days = data ? groupByDay(data.jobs, only) : []
  const onlyLabel = JOB_EXTRAS.find(({ key }) => key === only)?.label

  const show = (next: FuelPeriod) => {
    setPeriod(next)
    setDay(null)
  }

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-3 gap-2">
        <Tile label="Hoy" totals={data?.summary.today} active={period === 'day' && isCurrent} onClick={() => show('day')} />
        <Tile label="Semana" totals={data?.summary.week} active={period === 'week' && isCurrent} onClick={() => show('week')} />
        <Tile label="Mes" totals={data?.summary.month} active={period === 'month' && isCurrent} onClick={() => show('month')} />
      </div>

      <section className="rounded-2xl border border-[rgba(55,53,47,0.09)] bg-white">
        <div className="space-y-3 border-b border-[rgba(55,53,47,0.09)] p-3">
          <PeriodPicker label="Ver los gastos por" period={period} anchor={anchor} today={today} onPeriodChange={setPeriod} onDayChange={setDay} />
          {data ? <Breakdown totals={data.totals} jobs={data.jobs} only={only} onOnly={setOnly} /> : <div className="h-24 animate-pulse rounded-xl bg-[rgba(55,53,47,0.05)]" />}
        </div>

        {loading && !data ? (
          <div className="space-y-2 p-3">{[0, 1, 2].map(i => <div key={i} className="h-12 animate-pulse rounded-lg bg-[rgba(55,53,47,0.05)]" />)}</div>
        ) : days.length === 0 ? (
          <div className="flex flex-col items-center gap-2 px-4 py-10 text-center">
            <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-[rgba(55,53,47,0.06)] text-[#787774]"><Receipt className="h-5 w-5" /></span>
            <p className="text-[13px] text-[#787774]">
              {onlyLabel ? `No anotaste ${onlyLabel.toLowerCase()} en estas fechas.` : 'No anotaste tolls, parking ni misceláneos en estas fechas.'}
            </p>
            <p className="text-[12px] text-[#9b9a97]">Se anotan en cada trabajo: ábrelo y toca {onlyLabel ?? 'Tolls, Parking o Misceláneos'}.</p>
          </div>
        ) : (
          <div className="divide-y divide-[rgba(55,53,47,0.08)]">
            {days.map(group => (
              <div key={group.date}>
                <div className="flex items-center justify-between bg-[rgba(55,53,47,0.02)] px-4 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-[#9b9a97]">
                  <span>{relativeDayLabel(group.date, today, formatKeyShort(group.date))}</span>
                  <span className="tabular-nums">{formatCurrency(group.total)}</span>
                </div>
                {group.jobs.map(job => <JobRow key={job.id} job={job} only={only} onOpen={onOpen} />)}
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  )
}
