'use client'

import { useState, type ReactNode } from 'react'
import { Plus, Receipt, Route, SquareParking } from 'lucide-react'
import { fuelRange, type FuelPeriod } from '@/lib/fuel'
import { JOB_EXTRAS, jobTitle, type JobExtraKey, type PaymentJob } from '@/lib/payment-jobs'
import { miscItemsLabel, miscTotal, type MiscExpense } from '@/lib/misc-expenses'
import { sumTripExpenses, tripExpensesFor, tripExpenseTotal, type TripExpenseSummary, type TripExpenseTotals } from '@/lib/trip-expenses'
import { formatKeyShort } from '@/lib/report-format'
import { formatCurrency, getFloridaDateString } from '@/lib/utils'
import { PeriodPicker } from '../PeriodPicker'
import { useFetchData } from './data'
import { MiscExpenseSheet } from './MiscExpenseSheet'
import { jobsLabel, PeriodTile } from './PeriodTile'
import { relativeDayLabel } from './shared'
import { shownColor } from '@/lib/display'

// Gastos del viaje: lo que anotaste en tolls, parking y misceláneos en cada
// trabajo, y los misceláneos del negocio anotados aparte, por día, semana
// (lunes a domingo) o mes, y cuánto te devuelven. Tocar un trabajo lo abre
// para corregirlo; tocar un misceláneo aparte, también.

interface ExpensesData {
  summary: TripExpenseSummary
  period: FuelPeriod
  start: string
  end: string
  today: string
  jobs: PaymentJob[]
  /** Misceláneos del negocio anotados aparte */
  misc: MiscExpense[]
  totals: TripExpenseTotals
}

/** "3 trabajos · 1 gasto aparte", o null si no hay nada */
function countsLabel(totals: TripExpenseTotals): string | null {
  const parts = [
    ...(totals.jobs > 0 ? [jobsLabel(totals.jobs)] : []),
    ...(totals.miscItems > 0 ? [miscItemsLabel(totals.miscItems)] : []),
  ]
  return parts.length > 0 ? parts.join(' · ') : null
}

/** Lo corto de los cuadros de arriba: los trabajos o, si no hay, los gastos aparte */
function tileCount(totals: TripExpenseTotals): string {
  if (totals.jobs > 0) return jobsLabel(totals.jobs)
  return totals.miscItems > 0 ? miscItemsLabel(totals.miscItems) : 'Nada'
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
      detail={totals ? tileCount(totals) : '…'}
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
  if (totals.refunded <= 0) return <p className="text-[12px] text-ink-2">Ninguna compañía te los devuelve: salen de tu bolsillo.</p>
  return (
    <p className="text-[12px] text-ink-2">
      Te devuelven <b className="text-emerald-700">{formatCurrency(totals.refunded)}</b>; pones tú <b className="text-ink">{formatCurrency(out)}</b>.
    </p>
  )
}

/**
 * Tolls, parking y misceláneos del periodo, y el total. Tocar uno deja solo
 * ese gasto (total, lo que te devuelven y la lista); tocarlo otra vez, todos.
 */
function Breakdown({ totals, jobs, misc, only, onOnly }: {
  readonly totals: TripExpenseTotals
  readonly jobs: readonly PaymentJob[]
  readonly misc: readonly MiscExpense[]
  readonly only: JobExtraKey | null
  readonly onOnly: (key: JobExtraKey | null) => void
}) {
  const shown = only ? sumTripExpenses(jobs, only, misc) : totals
  const onlyLabel = JOB_EXTRAS.find(({ key }) => key === only)?.label
  const counts = countsLabel(shown)
  return (
    <div className="space-y-2">
      <div className="grid grid-cols-3 gap-1 rounded-xl bg-ink/[0.04] p-1 text-center" role="group" aria-label="Ver un solo gasto">
        {JOB_EXTRAS.map(({ key, label }) => {
          const active = only === key
          return (
            <button
              key={key}
              type="button"
              aria-pressed={active}
              onClick={() => onOnly(active ? null : key)}
              className={`min-w-0 rounded-lg px-1 py-1.5 transition-[background-color,box-shadow,transform] touch-manipulation active:scale-[0.97] ${active ? 'bg-white shadow-sm ring-1 ring-ink/[0.16]' : 'hover:bg-ink/[0.05]'}`}
            >
              <span className={`flex items-center justify-center gap-1 text-[10px] font-semibold uppercase tracking-wide ${active ? 'text-ink' : 'text-ink-3'}`}>
                {ICONS[key]}
                <span className="truncate">{label}</span>
              </span>
              <span className={`mt-0.5 block truncate text-[16px] font-bold tabular-nums ${totals[key] > 0 ? 'text-ink' : 'text-ink-4'}`}>{formatCurrency(totals[key])}</span>
            </button>
          )
        })}
      </div>
      <div className="flex items-baseline justify-between gap-2 px-1">
        <span className="min-w-0 text-[13px] text-ink-2">
          {onlyLabel ? `Solo ${onlyLabel.toLowerCase()}` : 'Total'}{counts ? ` · ${counts}` : ''}
          {only && (
            <button type="button" onClick={() => onOnly(null)} className="ml-2 font-semibold text-brand hover:underline">
              Ver todos
            </button>
          )}
        </span>
        <span className="text-[18px] font-bold tabular-nums text-ink">{formatCurrency(shown.total)}</span>
      </div>
      <div className="px-1"><RefundNote totals={shown} /></div>
    </div>
  )
}

interface DayGroup {
  date: string
  total: number
  jobs: PaymentJob[]
  misc: MiscExpense[]
}

/** Los trabajos con gastos y los misceláneos aparte de cada día, del más nuevo al más viejo */
function groupByDay(jobs: readonly PaymentJob[], misc: readonly MiscExpense[], only: JobExtraKey | null): DayGroup[] {
  const days = new Map<string, DayGroup>()
  const dayOf = (date: string) => {
    const group = days.get(date) ?? { date, total: 0, jobs: [], misc: [] }
    days.set(date, group)
    return group
  }
  for (const job of jobs) {
    if (tripExpenseTotal(job, only) > 0) dayOf(job.date).jobs.push(job)
  }
  if (!only || only === 'misc') for (const expense of misc) dayOf(expense.date).misc.push(expense)
  return [...days.values()]
    .map(group => ({
      ...group,
      total: Math.round((group.jobs.reduce((sum, job) => sum + tripExpenseTotal(job, only), 0) + miscTotal(group.misc)) * 100) / 100,
    }))
    .sort((a, b) => b.date.localeCompare(a.date))
}

function MiscRow({ expense, onOpen }: { readonly expense: MiscExpense; readonly onOpen: (expense: MiscExpense) => void }) {
  return (
    <button type="button" onClick={() => onOpen(expense)} className="flex w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-ink/[0.03] touch-manipulation">
      <span className="flex h-2.5 w-2.5 flex-shrink-0 items-center justify-center" aria-hidden>
        <Receipt className="h-3.5 w-3.5 text-ink-3" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[14px] font-semibold text-ink">{expense.note}</span>
        <span className="block truncate text-[12px] text-ink-2">Misceláneo del negocio · aparte</span>
      </span>
      <span className="flex-shrink-0 text-[15px] font-bold tabular-nums text-ink">{formatCurrency(expense.amount)}</span>
    </button>
  )
}

function JobRow({ job, only, onOpen }: { readonly job: PaymentJob; readonly only: JobExtraKey | null; readonly onOpen: (job: PaymentJob) => void }) {
  const spent = tripExpensesFor(job, only)
  const parts = JOB_EXTRAS.filter(({ key }) => spent[key] > 0).map(({ key, label }) => `${label} ${formatCurrency(spent[key])}`)
  return (
    <button type="button" onClick={() => onOpen(job)} className="flex w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-ink/[0.03] touch-manipulation">
      <span className="h-2.5 w-2.5 flex-shrink-0 rounded-full" style={{ backgroundColor: shownColor(job.company?.color ?? '#9b9a97') }} aria-hidden />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[14px] font-semibold text-ink">{jobTitle(job)}</span>
        <span className="block truncate text-[12px] tabular-nums text-ink-2">{parts.join(' · ')}</span>
      </span>
      <span className="flex-shrink-0 text-[15px] font-bold tabular-nums text-ink">{formatCurrency(tripExpenseTotal(job, only))}</span>
    </button>
  )
}

interface TripExpensesPanelProps {
  /** Cambia cuando se guarda un trabajo: se vuelve a pedir */
  readonly refreshKey: number
  readonly onOpen: (job: PaymentJob) => void
  /** Se anotó, corrigió o borró un misceláneo aparte */
  readonly onChanged: (message: string) => void
}

export function TripExpensesPanel({ refreshKey, onOpen, onChanged }: TripExpensesPanelProps) {
  const today = getFloridaDateString()
  // Abre en la semana que corre (lunes a domingo), como Trabajos y Cobros
  const [period, setPeriod] = useState<FuelPeriod>('week')
  /** Un día dentro del periodo que se ve (null: el periodo de hoy) */
  const [day, setDay] = useState<string | null>(null)
  const anchor = day ?? today
  /** Solo un gasto (tocando Tolls, Parking o Misceláneos); null = todos */
  const [only, setOnly] = useState<JobExtraKey | null>(null)
  /** Hoja de un misceláneo aparte: null cerrada; 'new' uno nuevo; o el que se corrige */
  const [sheet, setSheet] = useState<MiscExpense | 'new' | null>(null)
  const [savedKey, setSavedKey] = useState(0)
  const { data, loading } = useFetchData<ExpensesData>(`/api/payment/expenses?r=${refreshKey}-${savedKey}&period=${period}&date=${anchor}`)
  const range = fuelRange(period, anchor)
  const isCurrent = range.start <= today && today <= range.end
  const misc = data?.misc ?? []
  const days = data ? groupByDay(data.jobs, misc, only) : []
  const onlyLabel = JOB_EXTRAS.find(({ key }) => key === only)?.label
  const showsMisc = !only || only === 'misc'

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

      <button
        type="button"
        onClick={() => setSheet('new')}
        className="group flex w-full items-center gap-3 rounded-2xl border border-ink/[0.06] bg-white px-4 py-3.5 text-left shadow-sm transition-[transform,box-shadow] duration-200 hover:-translate-y-0.5 hover:shadow-md touch-manipulation"
      >
        <span className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-2xl bg-brand-gradient text-white shadow-hero transition-transform duration-200 group-hover:scale-105">
          <Plus className="h-5 w-5" strokeWidth={2.5} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[15px] font-bold text-ink">Anotar misceláneo del negocio</span>
          <span className="block text-[12px] text-ink-2">Lavado del carro, accesorios… lo que no es de un trabajo</span>
        </span>
      </button>

      <section className="rounded-2xl border border-ink/[0.09] bg-white">
        <div className="space-y-3 border-b border-ink/[0.09] p-3">
          <PeriodPicker label="Ver los gastos por" period={period} anchor={anchor} today={today} onPeriodChange={setPeriod} onDayChange={setDay} />
          {data ? <Breakdown totals={data.totals} jobs={data.jobs} misc={misc} only={only} onOnly={setOnly} /> : <div className="h-24 animate-pulse rounded-xl bg-ink/[0.05]" />}
        </div>

        {loading && !data ? (
          <div className="space-y-2 p-3">{[0, 1, 2].map(i => <div key={i} className="h-12 animate-pulse rounded-lg bg-ink/[0.05]" />)}</div>
        ) : days.length === 0 ? (
          <div className="flex flex-col items-center gap-2 px-4 py-10 text-center">
            <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-ink/[0.06] text-ink-2"><Receipt className="h-5 w-5" /></span>
            <p className="text-[13px] text-ink-2">
              {onlyLabel ? `No anotaste ${onlyLabel.toLowerCase()} en estas fechas.` : 'No anotaste tolls, parking ni misceláneos en estas fechas.'}
            </p>
            <p className="text-[12px] text-ink-3">
              Se anotan en cada trabajo: ábrelo y toca {onlyLabel ?? 'Tolls, Parking o Misceláneos'}.
              {showsMisc && ' Los del negocio que no son de un trabajo, con «Anotar misceláneo».'}
            </p>
          </div>
        ) : (
          <div className="divide-y divide-ink/[0.08]">
            {days.map(group => (
              <div key={group.date}>
                <div className="flex items-center justify-between bg-ink/[0.02] px-4 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-ink-3">
                  <span>{relativeDayLabel(group.date, today, formatKeyShort(group.date))}</span>
                  <span className="tabular-nums">{formatCurrency(group.total)}</span>
                </div>
                {group.jobs.map(job => <JobRow key={job.id} job={job} only={only} onOpen={onOpen} />)}
                {group.misc.map(expense => <MiscRow key={expense.id} expense={expense} onOpen={setSheet} />)}
              </div>
            ))}
          </div>
        )}
      </section>

      {sheet && (
        <MiscExpenseSheet
          editing={sheet === 'new' ? null : sheet}
          onClose={() => setSheet(null)}
          onSaved={message => {
            setSheet(null)
            setSavedKey(k => k + 1)
            onChanged(message)
          }}
        />
      )}
    </div>
  )
}
