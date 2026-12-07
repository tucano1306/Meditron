'use client'

import { useState } from 'react'
import { HandCoins } from 'lucide-react'
import { fuelRange, type FuelPeriod } from '@/lib/fuel'
import { jobTitle, type PaymentJob } from '@/lib/payment-jobs'
import { sumTips, type TipSummary, type TipTotals } from '@/lib/cash-tips'
import { formatKeyShort, formatTime12 } from '@/lib/report-format'
import { formatCurrency, getFloridaDateString } from '@/lib/utils'
import { PeriodPicker } from '../PeriodPicker'
import { useFetchData } from './data'
import { jobsLabel, PeriodTile } from './PeriodTile'
import { relativeDayLabel } from './shared'

// Propinas en cash: lo que el pasajero te dio aparte del pago, por día, semana
// (lunes a domingo) o mes, para llevar la cuenta. Tocar un trabajo lo abre.

interface TipsData {
  summary: TipSummary
  period: FuelPeriod
  start: string
  end: string
  today: string
  jobs: PaymentJob[]
  totals: TipTotals
}

function Tile({ label, totals, active, onClick }: {
  readonly label: string
  readonly totals: TipTotals | undefined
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

function groupByDay(jobs: readonly PaymentJob[]): { date: string; total: number; jobs: PaymentJob[] }[] {
  const days = new Map<string, PaymentJob[]>()
  for (const job of jobs) days.set(job.date, [...(days.get(job.date) ?? []), job])
  return [...days.entries()].map(([date, list]) => ({ date, jobs: list, total: sumTips(list).total }))
}

function JobRow({ job, onOpen }: { readonly job: PaymentJob; readonly onOpen: (job: PaymentJob) => void }) {
  const title = jobTitle(job)
  const company = job.company && job.company.name !== title ? job.company.name : null
  return (
    <button type="button" onClick={() => onOpen(job)} className="flex w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-[rgba(55,53,47,0.03)] touch-manipulation">
      <span className="h-2.5 w-2.5 flex-shrink-0 rounded-full" style={{ backgroundColor: job.company?.color ?? '#9b9a97' }} aria-hidden />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[14px] font-semibold text-[#37352f]">{title}</span>
        <span className="block truncate text-[12px] tabular-nums text-[#787774]">
          {formatTime12(job.startTime)}{company ? ` · ${company}` : ''}{job.jobNumber ? ` · #${job.jobNumber}` : ''}
        </span>
      </span>
      <span className="flex-shrink-0 text-[15px] font-bold tabular-nums text-emerald-700">{formatCurrency(job.tip)}</span>
    </button>
  )
}

interface CashTipsPanelProps {
  /** Cambia cuando se guarda un trabajo: se vuelve a pedir */
  readonly refreshKey: number
  readonly onOpen: (job: PaymentJob) => void
}

export function CashTipsPanel({ refreshKey, onOpen }: CashTipsPanelProps) {
  const today = getFloridaDateString()
  const [period, setPeriod] = useState<FuelPeriod>('month')
  /** Un día dentro del periodo que se ve (null: el periodo de hoy) */
  const [day, setDay] = useState<string | null>(null)
  const anchor = day ?? today
  const { data, loading } = useFetchData<TipsData>(`/api/payment/tips?r=${refreshKey}&period=${period}&date=${anchor}`)
  const range = fuelRange(period, anchor)
  const isCurrent = range.start <= today && today <= range.end
  const days = data ? groupByDay(data.jobs) : []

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
          <PeriodPicker label="Ver las propinas por" period={period} anchor={anchor} today={today} onPeriodChange={setPeriod} onDayChange={setDay} />
          {data ? (
            <div className="space-y-1 px-1">
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-[13px] text-[#787774]">Propinas{data.totals.jobs > 0 ? ` · ${jobsLabel(data.totals.jobs)}` : ''}</span>
                <span className="text-[22px] font-bold tabular-nums text-emerald-700">{formatCurrency(data.totals.total)}</span>
              </div>
              <p className="text-[12px] text-[#787774]">Te las dio el pasajero aparte: no entran en lo que te debe la compañía.</p>
            </div>
          ) : <div className="h-14 animate-pulse rounded-xl bg-[rgba(55,53,47,0.05)]" />}
        </div>

        {loading && !data ? (
          <div className="space-y-2 p-3">{[0, 1, 2].map(i => <div key={i} className="h-12 animate-pulse rounded-lg bg-[rgba(55,53,47,0.05)]" />)}</div>
        ) : days.length === 0 ? (
          <div className="flex flex-col items-center gap-2 px-4 py-10 text-center">
            <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-[rgba(55,53,47,0.06)] text-[#787774]"><HandCoins className="h-5 w-5" /></span>
            <p className="text-[13px] text-[#787774]">No anotaste propinas en estas fechas.</p>
            <p className="text-[12px] text-[#9b9a97]">Se anotan en cada trabajo: ábrelo y toca la propina.</p>
          </div>
        ) : (
          <div className="divide-y divide-[rgba(55,53,47,0.08)]">
            {days.map(group => (
              <div key={group.date}>
                <div className="flex items-center justify-between bg-[rgba(55,53,47,0.02)] px-4 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-[#9b9a97]">
                  <span>{relativeDayLabel(group.date, today, formatKeyShort(group.date))}</span>
                  <span className="tabular-nums">{formatCurrency(group.total)}</span>
                </div>
                {group.jobs.map(job => <JobRow key={job.id} job={job} onOpen={onOpen} />)}
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  )
}
