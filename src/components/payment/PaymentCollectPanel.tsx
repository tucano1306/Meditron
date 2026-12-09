'use client'

import { useState } from 'react'
import { CalendarDays, CheckCircle2 } from 'lucide-react'
import { formatCurrency, getFloridaDateString } from '@/lib/utils'
import { formatKeyShort, formatTime12 } from '@/lib/report-format'
import type { DateRange } from '@/lib/date-keys'
import { formatRange } from '@/lib/display'
import { scheduledPeriod } from '@/lib/pay-schedule'
import { jobOwed, jobPay, jobTitle, methodLabel, newestJobFirst, type PaymentJob } from '@/lib/payment-jobs'
import { METHOD_ICONS } from './shared'
import { countLabel } from '@/lib/pay-companies'

// Cobros: lo que te deben, gastos incluidos (el total está arriba, en la
// tarjeta morada). Aquí, por compañía y por periodo de pago, para cobrarlo.

interface CollectGroup {
  key: string
  label: string
  color: string | null
  perDay: boolean
  jobs: PaymentJob[]
}

/**
 * Lo que falta por cobrar, agrupado por compañía (o por cliente si no tiene),
 * con el trabajo más nuevo primero: así el periodo en curso queda arriba
 */
function groupPending(jobs: PaymentJob[]): CollectGroup[] {
  const groups = new Map<string, CollectGroup>()
  for (const job of [...jobs].sort(newestJobFirst)) {
    const key = job.companyId ? `company:${job.companyId}` : `client:${job.client ?? ''}`
    const group = groups.get(key) ?? {
      key,
      label: job.company?.name ?? job.client ?? 'Sin cliente',
      color: job.company?.color ?? null,
      perDay: job.company?.payType === 'per_day',
      jobs: [],
    }
    group.jobs.push(job)
    groups.set(key, group)
  }
  // Primero las compañías, luego los clientes sueltos
  return [...groups.values()].sort((a, b) => Number(Boolean(b.color)) - Number(Boolean(a.color)))
}

interface PeriodGroup {
  key: string
  /** Periodo de pago de la compañía (null: sin frecuencia o antes de ponerla) */
  period: DateRange | null
  jobs: PaymentJob[]
}

/** Trabajos de una compañía repartidos en sus periodos de pago (ya vienen del más nuevo al más viejo) */
function groupByPeriod(jobs: PaymentJob[]): PeriodGroup[] {
  const groups: PeriodGroup[] = []
  for (const job of jobs) {
    const period = scheduledPeriod(job.company?.paySchedules ?? [], job.date)
    const key = period?.start ?? 'none'
    const group = groups.find(g => g.key === key)
    if (group) group.jobs.push(job)
    else groups.push({ key, period, jobs: [job] })
  }
  return groups
}

/** Un trabajo en Cobros: lo que te deben por él, gastos incluidos */
function CollectJobCard({ job, onOpen }: { readonly job: PaymentJob; readonly onOpen: (job: PaymentJob) => void }) {
  const owed = jobOwed(job)
  const extras = owed - jobPay(job)
  const title = jobTitle(job)
  return (
    <button
      type="button"
      onClick={() => onOpen(job)}
      className="group flex w-full items-center gap-3 rounded-xl border border-ink/[0.09] bg-white p-3 text-left shadow-sm transition-[transform,box-shadow,border-color] duration-150 hover:-translate-y-0.5 hover:border-ink/[0.18] hover:shadow-md touch-manipulation active:scale-[0.99]"
    >
      <div className="flex w-[62px] flex-shrink-0 flex-col justify-center border-r border-ink/[0.08] pr-2 text-[11px] leading-tight tabular-nums text-ink-2">
        <span className="font-semibold text-ink">{formatKeyShort(job.date)}</span>
        <span>{formatTime12(job.startTime)}</span>
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          {job.company && <span className="h-2.5 w-2.5 flex-shrink-0 rounded-full" style={{ backgroundColor: job.company.color }} aria-hidden />}
          <span className="truncate text-[14px] font-semibold text-ink">{title}</span>
        </div>
        <div className="mt-1 flex flex-wrap items-center gap-1">
          {job.jobNumber && title !== `Trabajo #${job.jobNumber}` && (
            <span className="rounded-md bg-brand px-1.5 py-0.5 font-mono text-[10px] font-semibold text-white">#{job.jobNumber}</span>
          )}
          {job.paymentMethod && (
            <span className="inline-flex items-center gap-1 rounded-md bg-ink/[0.06] px-1.5 py-0.5 text-[10px] text-ink-2">
              {METHOD_ICONS[job.paymentMethod]}
              {methodLabel(job.paymentMethod)}
            </span>
          )}
        </div>
      </div>
      <div className="flex flex-shrink-0 flex-col items-end gap-0.5">
        <span className="text-[16px] font-bold tabular-nums text-amber-700">{formatCurrency(owed)}</span>
        {extras > 0.004 && <span className="text-[10px] tabular-nums text-ink-2">incl. {formatCurrency(extras)} de gastos</span>}
      </div>
    </button>
  )
}

interface PaymentCollectPanelProps {
  /** Trabajos por cobrar que ya cuentan (cerrados); null mientras llegan */
  readonly jobs: PaymentJob[] | null
  readonly onOpen: (job: PaymentJob) => void
  /** Se cobraron (o se deshizo el cobro de) trabajos; `undo` revierte */
  readonly onChanged: (message: string, undo?: () => Promise<void>) => void
}

export function PaymentCollectPanel({ jobs, onOpen, onChanged }: PaymentCollectPanelProps) {
  const today = getFloridaDateString()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const setStatus = async (ids: string[], status: 'paid' | 'pending') => {
    const res = await fetch('/api/payment/jobs/collect', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids, status }),
    })
    const json = await res.json()
    if (!json.success) throw new Error(json.error || 'No se pudo actualizar')
  }

  const collect = async (list: PaymentJob[]) => {
    if (list.length === 0) return
    setBusy(true)
    setError(null)
    const ids = list.map(j => j.id)
    const total = list.reduce((sum, j) => sum + jobOwed(j), 0)
    try {
      await setStatus(ids, 'paid')
      onChanged(
        `${list.length === 1 ? 'Trabajo cobrado' : `${list.length} trabajos cobrados`} · ${formatCurrency(total)}`,
        () => setStatus(ids, 'pending'),
      )
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error de conexión')
    } finally {
      setBusy(false)
    }
  }

  if (!jobs) {
    return <div className="h-48 rounded-xl border border-ink/[0.09] bg-white animate-pulse" />
  }

  if (jobs.length === 0) {
    return (
      <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 px-6 py-10 text-center">
        <CheckCircle2 className="mx-auto h-10 w-10 text-emerald-500 animate-pop-in" />
        <p className="mt-3 text-[16px] font-bold text-emerald-900">Todo cobrado</p>
        <p className="mt-1 text-[13px] text-emerald-800/80">
          Cuando guardes un trabajo como “por cobrar”, aparecerá aquí para que no se te olvide.
        </p>
      </div>
    )
  }

  return (
    <div className="space-y-4">
      {/* Por compañía o cliente */}
      {groupPending(jobs).map(({ key, label, color, perDay, jobs: list }) => {
        const subtotal = list.reduce((sum, j) => sum + jobOwed(j), 0)
        const units = perDay ? new Set(list.map(j => j.date)).size : list.length
        return (
          <section key={key} className="space-y-2">
            <div className="flex items-center justify-between gap-2 px-1">
              <div className="flex min-w-0 items-center gap-2 text-[13px] font-bold text-ink">
                {color && <span className="h-2.5 w-2.5 flex-shrink-0 rounded-full" style={{ backgroundColor: color }} aria-hidden />}
                <span className="truncate">{label}</span>
                <span className="flex-shrink-0 font-normal text-ink-2 tabular-nums">· {formatCurrency(subtotal)}{color ? ` · ${countLabel(units, perDay)}` : ''}</span>
              </div>
              <button
                type="button"
                data-guide="collect-mark"
                onClick={() => collect(list)}
                disabled={busy}
                className="flex-shrink-0 rounded-lg px-2.5 py-1 text-[12px] font-semibold text-emerald-700 hover:bg-emerald-50 disabled:opacity-50"
              >
                Cobrar {list.length > 1 ? 'todo' : ''}
              </button>
            </div>
            {groupByPeriod(list).map(({ key: periodKey, period, jobs: periodJobs }, _index, periods) => (
              <div key={periodKey} className="space-y-2">
                {/* Con frecuencia de pago: cada periodo con su estado */}
                {(period || periods.length > 1) && (
                  <div className="flex items-center gap-1.5 px-1 pt-1 text-[11px] font-semibold uppercase tracking-wide text-ink-3">
                    <CalendarDays className="h-3 w-3" />
                    {period ? formatRange(period.start, period.end) : 'Anteriores'}
                    {period && (period.end >= today
                      ? <span className="normal-case tracking-normal text-amber-700">· en curso, cierra el {formatKeyShort(period.end)}</span>
                      : <span className="normal-case tracking-normal">· cerrado</span>)}
                  </div>
                )}
                {periodJobs.map(job => <CollectJobCard key={job.id} job={job} onOpen={onOpen} />)}
              </div>
            ))}
          </section>
        )
      })}

      {error && <div className="rounded-lg border border-[#fecaca] bg-[#fef2f2] px-3 py-2 text-[13px] text-[#dc2626]">{error}</div>}
    </div>
  )
}
