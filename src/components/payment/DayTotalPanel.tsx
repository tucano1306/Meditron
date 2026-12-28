'use client'

import { HandCoins, Pencil, Plus } from 'lucide-react'
import { formatCurrency, getFloridaDateString } from '@/lib/utils'
import { formatHM, shownColor, withAlpha } from '@/lib/display'
import { formatKeyShort, formatTime12 } from '@/lib/report-format'
import { addDaysToKey, weekdayOfKey } from '@/lib/date-keys'
import type { PayCompany } from '@/lib/pay-companies'
import type { PaymentJob } from '@/lib/payment-jobs'
import { useFetchData, type JobsResult } from './data'
import { paymentWeek } from './WeekNav'
import { PAY_ACCENT } from './shared'

// Lo de una compañía de «Total del día» (como Lyft) en lugar del cronómetro:
// el total de hoy, cada día de la semana con su total, lo de la semana y el
// promedio por día. Tocar un día lo abre para anotarlo o cambiarlo. Solo se
// piden y se suman los días de esa compañía (nunca se mezcla con otra).

interface DayTotalPanelProps {
  readonly company: PayCompany
  /** Cambia cuando se guardó algo: se vuelve a pedir la semana */
  readonly refreshKey: number
  /** Abrir un día: su total si ya está, o null para anotarlo */
  readonly onOpen: (date: string, job: PaymentJob | null) => void
}

const WEEKDAY_SHORT = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb']

/** Cómo se llama el día en los botones y avisos: "hoy", "ayer" o "lun 28 dic" */
export function dayWord(date: string, today: string): string {
  if (date === today) return 'hoy'
  if (date === addDaysToKey(today, -1)) return 'ayer'
  return formatKeyShort(date)
}

const round2 = (n: number) => Math.round(n * 100) / 100

/** Lo que se hizo en un registro: el pago con las propinas */
const totalOf = (job: PaymentJob) => round2(job.amount + job.tip)

/** "$187" o "$1.2k" para que quepa en la casilla del día */
function cellMoney(value: number): string {
  if (value >= 1000) return `$${(value / 1000).toFixed(1)}k`
  return `$${Math.round(value)}`
}

interface DayInfo {
  date: string
  jobs: PaymentJob[]
  total: number
}

export function DayTotalPanel({ company, refreshKey, onOpen }: DayTotalPanelProps) {
  const today = getFloridaDateString()
  const week = paymentWeek(today)
  const url = `/api/payment/jobs?from=${week.start}&to=${week.end}&companyId=${encodeURIComponent(company.id)}&r=${refreshKey}`
  const { data, error } = useFetchData<JobsResult>(url, company.id)
  // Solo los de esta compañía, aunque el servidor ya filtra
  const jobs = (data?.jobs ?? []).filter(job => job.companyId === company.id)

  const days: DayInfo[] = Array.from({ length: 7 }, (_, i) => {
    const date = addDaysToKey(week.start, i)
    const ofDay = jobs.filter(job => job.date === date).sort((a, b) => a.startTime.localeCompare(b.startTime))
    return { date, jobs: ofDay, total: round2(ofDay.reduce((sum, job) => sum + totalOf(job), 0)) }
  })
  const worked = days.filter(day => day.jobs.length > 0)
  const weekTotal = round2(worked.reduce((sum, day) => sum + day.total, 0))
  const average = worked.length > 0 ? weekTotal / worked.length : 0
  const todayInfo = days.find(day => day.date === today) ?? { date: today, jobs: [], total: 0 }
  const todayJob = todayInfo.jobs[0] ?? null
  const todayTips = round2(todayInfo.jobs.reduce((sum, job) => sum + job.tip, 0))
  const todaySeconds = todayInfo.jobs.reduce((sum, job) => sum + (job.duration ?? 0), 0)
  const loading = data === null && !error
  const tint = shownColor(company.color)

  return (
    <div className="space-y-4 pt-1" data-day-total-panel>
      {/* Hoy */}
      <div className="text-center">
        <div className="flex items-center justify-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-ink-2">
          <HandCoins className="h-3.5 w-3.5" />
          Total de hoy
        </div>
        {todayJob ? (
          <>
            <div className="mt-1 text-[44px] font-extrabold leading-none tracking-tight tabular-nums text-ink" data-day-total-today>{formatCurrency(todayInfo.total)}</div>
            <div className="mt-2 flex flex-wrap items-center justify-center gap-1.5 text-[12px] tabular-nums">
              {todayTips > 0 && <span className="rounded-full bg-emerald-50 px-2.5 py-1 font-semibold text-emerald-800 ring-1 ring-inset ring-emerald-200">Propinas {formatCurrency(todayTips)}</span>}
              {todaySeconds > 0 && (
                <span className="rounded-full bg-ink/[0.05] px-2.5 py-1 text-ink-2">
                  {formatTime12(todayJob.startTime)} → {formatTime12(todayInfo.jobs[todayInfo.jobs.length - 1].endTime)} · {formatHM(todaySeconds)} · {formatCurrency(round2(todayInfo.total / (todaySeconds / 3600)))}/h
                </span>
              )}
            </div>
          </>
        ) : (
          <>
            <div className="mt-1 text-[32px] font-extrabold leading-tight tracking-tight text-ink/[0.3]" data-day-total-today>{loading ? '…' : 'Sin anotar'}</div>
            <p className="mt-1 text-balance text-[12px] text-ink-2">{`Al terminar el día, anota lo que hiciste en ${company.name}`}</p>
          </>
        )}
      </div>

      <button
        type="button"
        data-day-total="open-today"
        onClick={() => onOpen(today, todayJob)}
        className="flex w-full items-center justify-center gap-2 rounded-xl py-3.5 text-[15px] font-semibold text-white shadow-sm transition-opacity hover:opacity-95 touch-manipulation active:scale-[0.99]"
        style={{ backgroundColor: PAY_ACCENT }}
      >
        {todayJob ? <Pencil className="h-4 w-4" /> : <Plus className="h-4 w-4" strokeWidth={2.5} />}
        {todayJob ? 'Cambiar lo de hoy' : 'Anotar el total de hoy'}
      </button>

      {/* La semana, día por día */}
      <div className="rounded-2xl border border-ink/[0.08] p-3" data-day-total-week>
        <div className="flex items-baseline justify-between gap-2">
          <span className="text-[12px] font-semibold text-ink">Esta semana</span>
          <span className="text-[15px] font-bold tabular-nums text-ink">{formatCurrency(weekTotal)}</span>
        </div>
        <div className="mt-2 grid grid-cols-7 gap-1">
          {days.map(day => {
            const future = day.date > today
            const filled = day.jobs.length > 0
            const isToday = day.date === today
            return (
              <button
                key={day.date}
                type="button"
                disabled={future}
                data-day={day.date}
                onClick={() => onOpen(day.date, day.jobs[0] ?? null)}
                aria-label={filled ? `${dayWord(day.date, today)}: ${formatCurrency(day.total)}` : `${dayWord(day.date, today)}: sin anotar`}
                className={`flex min-w-0 flex-col items-center rounded-xl px-0.5 py-1.5 transition-colors touch-manipulation disabled:opacity-40 ${isToday ? 'ring-2 ring-inset' : ''} ${filled ? '' : 'bg-ink/[0.03] hover:bg-ink/[0.06]'}`}
                style={{
                  ...(filled ? { backgroundColor: withAlpha(tint, 0.12) } : {}),
                  ...(isToday ? { ['--tw-ring-color' as string]: PAY_ACCENT } : {}),
                }}
              >
                <span className="text-[10px] font-semibold uppercase text-ink-2">{WEEKDAY_SHORT[weekdayOfKey(day.date)]}</span>
                <span className="text-[13px] font-bold tabular-nums text-ink">{Number(day.date.slice(8))}</span>
                <span className={`mt-0.5 w-full truncate text-center text-[11px] font-semibold tabular-nums ${filled ? 'text-ink' : 'text-ink-4'}`}>{filled ? cellMoney(day.total) : '—'}</span>
              </button>
            )
          })}
        </div>
        <p className="mt-2 text-center text-[12px] tabular-nums text-ink-2">
          {worked.length === 0
            ? 'Toca un día para anotar su total'
            : `${worked.length} ${worked.length === 1 ? 'día' : 'días'} · promedio ${formatCurrency(round2(average))} por día`}
        </p>
      </div>
    </div>
  )
}
