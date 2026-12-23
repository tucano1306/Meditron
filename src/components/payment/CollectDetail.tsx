'use client'

import { CalendarDays, Check, ChevronRight, Loader2, Plus } from 'lucide-react'
import { formatCurrency, getFloridaDateString } from '@/lib/utils'
import { formatKeyLong, formatKeyShort } from '@/lib/report-format'
import { formatRange } from '@/lib/display'
import { scheduledPeriod } from '@/lib/pay-schedule'
import { isCoveredByDayPay, isJobCounted, JOB_EXTRAS, jobOwed, jobPay, jobRefunds, type PaymentJob } from '@/lib/payment-jobs'
import { tripExpensesOf } from '@/lib/trip-expenses'
import { EditHint, TapToEdit } from '../TapToEdit'
import { floridaDateKey } from './data'
import { PendingPill } from './shared'

// Un trabajo visto desde Cobros: solo lo del cobro, con los gastos que te
// devuelven. Lo del trabajo (gasolina, datos, notas) está en "Ver trabajo".
// El parking va con lo que te pagan por él (el garantizado de la compañía si
// pagaste menos) y debajo lo que pagaste.

interface CollectDetailProps {
  readonly job: PaymentJob
  /** Acción en curso ('status' = marcando cobrado / por cobrar) */
  readonly busy: string | null
  readonly onToggleStatus: () => void
  /** Anotar o corregir tolls, parking y misceláneos */
  readonly onEditExtras: () => void
  readonly onViewJob: () => void
}

function Line({ label, value, detail }: { readonly label: string; readonly value: number; readonly detail?: string | null }) {
  return (
    <div>
      <div className="flex items-center justify-between gap-3">
        <span className="text-ink-2">{label}</span>
        <span className="font-semibold tabular-nums text-ink">{formatCurrency(value)}</span>
      </div>
      {detail && <div className="text-right text-[11px] tabular-nums text-ink-3">{detail}</div>}
    </div>
  )
}

/**
 * Debajo del parking, si te pagan más de lo que pagaste: "Pagaste $4.00 ·
 * Larrys private paga mínimo $10.00" (o "te pagaron", según el reporte)
 */
function parkingDetail(job: PaymentJob, back: number, payer: string): string | null {
  const spent = tripExpensesOf(job).parking
  if (spent <= 0 || back - spent < 0.005) return null
  const paid = job.fare?.paidLines ? 'te pagaron' : `${payer} paga mínimo`
  return `Pagaste ${formatCurrency(spent)} · ${paid} ${formatCurrency(back)}`
}

export function CollectDetail({ job, busy, onToggleStatus, onEditExtras, onViewJob }: CollectDetailProps) {
  const today = getFloridaDateString()
  const pending = job.paymentStatus === 'pending'
  // Solo se cobra cerrado: uno en curso no se puede marcar cobrado
  const open = !isJobCounted(job)
  const refunds = jobRefunds(job)
  const extras = JOB_EXTRAS.filter(e => refunds[e.key] > 0)
  const period = scheduledPeriod(job.company?.paySchedules ?? [], job.date)
  const payer = job.company?.name ?? job.client ?? 'El cliente'

  return (
    <div className="space-y-4">
      {/* Lo que te deben (o te pagaron): el pago más lo que te devuelven */}
      <section className={`rounded-2xl p-4 ${pending ? 'bg-amber-50' : 'bg-emerald-50'}`}>
        <div className={`text-[11px] font-semibold uppercase tracking-wide ${pending ? 'text-amber-800' : 'text-emerald-800'}`}>
          {pending ? `${payer} te debe` : `${payer} te pagó`} · con gastos
        </div>
        <div className={`mt-1 text-[34px] font-bold leading-none tabular-nums ${pending ? 'text-amber-700' : 'text-emerald-700'}`}>
          {formatCurrency(jobOwed(job))}
        </div>
        <div className="mt-4 space-y-2 border-t border-ink/[0.08] pt-3 text-[13px]">
          <Line label={job.autoPay ? 'Pago del día' : 'Pago'} value={jobPay(job)} />
          {isCoveredByDayPay(job) && <p className="text-[11px] text-ink-3">El pago de este día está en otro registro.</p>}
          {extras.length > 0 ? (
            <TapToEdit onEdit={onEditExtras} label="Editar tolls, parking y misceláneos" className="block space-y-2 rounded-lg">
              {extras.map(e => <Line key={e.key} label={e.label} value={refunds[e.key]} detail={e.key === 'parking' ? parkingDetail(job, refunds.parking, payer) : null} />)}
              <span className="flex items-center gap-1 text-[11px] text-ink-3">Te los devuelven: no cuentan como ganancia <EditHint /></span>
            </TapToEdit>
          ) : (
            <button
              type="button"
              onClick={onEditExtras}
              className="inline-flex items-center gap-1 text-[12px] font-semibold text-brand touch-manipulation"
            >
              <Plus className="h-3.5 w-3.5" /> Agregar tolls, parking o misceláneos
            </button>
          )}
        </div>
        {job.tip > 0 && (
          <p className="mt-3 border-t border-ink/[0.08] pt-2 text-[11px] text-ink-3">
            La propina cash de {formatCurrency(job.tip)} ya la tienes: no se cobra.
          </p>
        )}
      </section>

      {/* Estado del cobro */}
      <div className={`flex items-center justify-between gap-3 rounded-xl border px-4 py-3 ${pending ? 'border-amber-200 bg-white' : 'border-emerald-200 bg-white'}`}>
        <div className="min-w-0">
          {pending ? <PendingPill /> : (
            <span className="inline-flex items-center gap-1 text-[13px] font-semibold text-emerald-800">
              <Check className="h-4 w-4" /> Cobrado
            </span>
          )}
          <div className="mt-1 text-[12px] text-ink-2">
            {pending
              ? (open ? 'Sigue en curso: ciérralo para cobrarlo.' : 'Todavía no te pagan este trabajo.')
              : job.paidAt ? `El ${formatKeyLong(floridaDateKey(job.paidAt)).toLowerCase()}` : 'Pagado'}
          </div>
        </div>
        <button
          type="button"
          onClick={onToggleStatus}
          disabled={busy !== null || (pending && open)}
          className={`flex-shrink-0 rounded-lg px-3 py-2 text-[13px] font-semibold transition-colors disabled:opacity-60 touch-manipulation ${pending ? 'bg-emerald-600 text-white hover:bg-emerald-700' : 'text-ink-2 hover:bg-ink/[0.05]'}`}
        >
          {busy === 'status' ? <Loader2 className="h-4 w-4 animate-spin" /> : pending ? 'Marcar cobrado' : 'Marcar por cobrar'}
        </button>
      </div>

      {/* En qué pago entra, si la compañía paga por periodos */}
      {period && (
        <div className="flex items-center gap-2 rounded-xl border border-ink/[0.09] px-4 py-3 text-[13px] text-ink-2">
          <CalendarDays className="h-4 w-4 flex-shrink-0 text-ink-3" />
          <span>
            Periodo {formatRange(period.start, period.end)}
            {period.end >= today ? ` · en curso, cierra el ${formatKeyShort(period.end)}` : ' · cerrado'}
          </span>
        </div>
      )}

      <button
        type="button"
        onClick={onViewJob}
        className="flex w-full items-center justify-center gap-1 rounded-xl py-2.5 text-[13px] font-semibold text-ink-2 hover:bg-ink/[0.04] hover:text-ink touch-manipulation"
      >
        Ver trabajo <ChevronRight className="h-4 w-4" />
      </button>
    </div>
  )
}
