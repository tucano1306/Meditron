'use client'

import { useEffect, useState } from 'react'
import { CalendarDays, Camera, Check, ChevronRight, Loader2, Plus } from 'lucide-react'
import { formatCurrency, getFloridaDateString } from '@/lib/utils'
import { formatKeyLong, formatKeyShort } from '@/lib/report-format'
import { formatRange } from '@/lib/display'
import { scheduledPeriod } from '@/lib/pay-schedule'
import { companyTip, isCoveredByDayPay, isJobCounted, JOB_EXTRAS, jobOwed, jobPay, jobRefunds, tipPaidByCompany, type PaymentJob } from '@/lib/payment-jobs'
import { tripExpensesOf } from '@/lib/trip-expenses'
import { EditHint, TapToEdit } from '../TapToEdit'
import { floridaDateKey } from './data'
import { jobProofs, type ProofPhoto } from './pay-proofs'
import { ProofPhotos } from './ProofPhotos'
import { PendingPill } from './shared'

// Un trabajo visto desde Cobros: solo lo del cobro, con los gastos que te
// devuelven. Lo del trabajo (gasolina, datos, notas) está en "Ver trabajo".
// El parking va con lo que te pagan por él (el garantizado de la compañía si
// pagaste menos) y debajo lo que pagaste. Regla de seguridad: aquí no se marca
// cobrado; queda cobrado solo con la foto del reporte de pago (al anotar el
// pago o guardar el reporte), y esa foto se ve aquí.

interface CollectDetailProps {
  readonly job: PaymentJob
  /** Acción en curso ('status' = pasando a por cobrar) */
  readonly busy: string | null
  /** Uno cobrado vuelve a por cobrar */
  readonly onUncollect: () => void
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

/** Cómo se cobra uno por cobrar: siempre con la foto del reporte de pago */
function howToCollect(job: PaymentJob): string {
  if (!isJobCounted(job)) return 'Sigue en curso: ciérralo cuando termine.'
  if (job.company?.payType === 'fare_share') return 'Queda cobrado al guardar su reporte de pago con la foto («Me pagaron»).'
  return 'Queda cobrado al anotar su pago con la foto del reporte o del depósito (en Cobros).'
}

/** Las fotos que respaldan el cobro de un trabajo cobrado (null mientras llegan) */
function usePaidProofs(job: PaymentJob): readonly ProofPhoto[] | null {
  const [photos, setPhotos] = useState<{ key: string; list: readonly ProofPhoto[] } | null>(null)
  const key = job.paymentStatus === 'paid' ? `${job.id}:${job.paidAt ?? ''}` : null
  useEffect(() => {
    if (!key) return
    let live = true
    void jobProofs([job.id]).then(result => {
      if (live) setPhotos({ key, list: result.ok ? result.data[job.id] ?? [] : [] })
    })
    return () => { live = false }
  }, [job.id, key])
  return photos && photos.key === key ? photos.list : null
}

export function CollectDetail({ job, busy, onUncollect, onEditExtras, onViewJob }: CollectDetailProps) {
  const today = getFloridaDateString()
  const pending = job.paymentStatus === 'pending'
  const proofs = usePaidProofs(job)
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
          {companyTip(job) > 0 && <Line label="Propinas" value={companyTip(job)} />}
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
        {job.tip > 0 && !tipPaidByCompany(job) && (
          <p className="mt-3 border-t border-ink/[0.08] pt-2 text-[11px] text-ink-3">
            La propina cash de {formatCurrency(job.tip)} ya la tienes: no se cobra.
          </p>
        )}
      </section>

      {/* Estado del cobro: por cobrar, o cobrado con la foto que lo respalda */}
      {pending ? (
        <div className="rounded-xl border border-amber-200 bg-white px-4 py-3" data-collect-state="pending">
          <PendingPill />
          <p className="mt-1 flex items-start gap-1.5 text-[12px] text-ink-2">
            <Camera className="mt-0.5 h-3.5 w-3.5 flex-shrink-0 text-ink-3" aria-hidden />
            {howToCollect(job)}
          </p>
        </div>
      ) : (
        <div className="space-y-2.5 rounded-xl border border-emerald-200 bg-white px-4 py-3" data-collect-state="paid">
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <span className="inline-flex items-center gap-1 text-[13px] font-semibold text-emerald-800">
                <Check className="h-4 w-4" /> Cobrado
              </span>
              <div className="mt-1 text-[12px] text-ink-2">
                {job.paidAt ? `El ${formatKeyLong(floridaDateKey(job.paidAt)).toLowerCase()}` : 'Pagado'}
              </div>
            </div>
            <button
              type="button"
              onClick={onUncollect}
              disabled={busy !== null}
              className="flex-shrink-0 rounded-lg px-3 py-2 text-[13px] font-semibold text-ink-2 transition-colors hover:bg-ink/[0.05] disabled:opacity-60 touch-manipulation"
            >
              {busy === 'status' ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Marcar por cobrar'}
            </button>
          </div>
          {proofs === null ? (
            <p className="flex items-center gap-2 text-[12px] text-ink-2"><Loader2 className="h-3.5 w-3.5 animate-spin" />Buscando la foto del reporte…</p>
          ) : proofs.length > 0 ? (
            <ProofPhotos photos={proofs} label="Foto del reporte de pago">
              {proofs.length === 1 ? 'La foto que respalda este cobro' : 'Las fotos que respaldan este cobro'}
            </ProofPhotos>
          ) : (
            <p className="text-[12px] text-amber-800">No tiene guardada la foto del reporte de pago.</p>
          )}
        </div>
      )}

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
