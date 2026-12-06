'use client'

import { useState } from 'react'
import { BadgeCheck, ChevronDown, Hourglass, Pencil, ScanText, UserRound } from 'lucide-react'
import { applyPlan, driverShareLines, fareState, percentLabel, round2, splitDriverPay, type PaidLine } from '@/lib/fare-share'
import { formatCurrency } from '@/lib/utils'
import type { PayCompany } from '@/lib/pay-companies'
import type { PaymentJob } from '@/lib/payment-jobs'
import { storedChoice } from '@/hooks/storedChoice'
import { PAY_ACCENT } from '../payment/shared'
import { FareImportSheet } from './FareImportSheet'

// Tarifa y pago de un trabajo de una compañía de % del viaje, dentro del
// detalle del trabajo: lo que tocaba, lo que pagaron y la diferencia.

/** El detalle por línea se ve siempre; si el usuario lo oculta, queda oculto */
const lineDetail = storedChoice<'shown' | 'hidden'>('meditron_fare_line_detail', ['shown', 'hidden'], 'shown')

function Lines({ title, lines }: { readonly title: string; readonly lines: readonly { label: string; amount: number; extra?: string }[] }) {
  return (
    <div>
      <div className="px-1 pb-1 text-[11px] font-semibold uppercase tracking-wide text-[#9b9a97]">{title}</div>
      <div className="divide-y divide-[rgba(55,53,47,0.06)] rounded-lg bg-[rgba(55,53,47,0.03)] px-3">
        {lines.map((line, i) => (
          <div key={i} className="flex items-center justify-between gap-3 py-1.5 text-[13px]">
            <span className="min-w-0 truncate text-[#37352f]">{line.label}</span>
            <span className="flex-shrink-0 tabular-nums text-[#37352f]">
              {line.extra && <span className="mr-1.5 text-[11px] text-[#9b9a97]">{line.extra}</span>}
              {formatCurrency(line.amount)}
            </span>
          </div>
        ))}
      </div>
    </div>
  )
}

const paidRows = (lines: readonly PaidLine[]) => lines.map(l => ({ label: l.label, amount: l.amount, extra: l.percent === null ? undefined : percentLabel(l.percent) }))

interface FareSectionProps {
  readonly job: PaymentJob
  readonly company: PayCompany | undefined
  /** Se guardó la tarifa: refresca el trabajo */
  readonly onChanged: (message: string) => void
}

export function FareSection({ job, company, onChanged }: FareSectionProps) {
  const [sheet, setSheet] = useState<'read' | 'manual' | null>(null)
  const open = lineDetail.useChoice() === 'shown'
  if (!company?.fare) return null
  const fare = job.fare
  const hasCharges = Boolean(fare && fare.charges.length > 0)
  const state = fare ? fareState(fare) : null
  const owner = company.fare.role === 'owner'

  const sheetEl = sheet && (
    <FareImportSheet
      company={company}
      job={job}
      startManual={sheet === 'manual'}
      stacked
      onClose={() => setSheet(null)}
      onSaved={(_saved, message) => { setSheet(null); onChanged(message) }}
    />
  )

  // Sin la captura: se invita a subirla
  if (!hasCharges) {
    return (
      <section className="space-y-2">
        {fare?.paidTotal !== null && fare?.paidTotal !== undefined && (
          <div className="flex items-center justify-between rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3">
            <span className="text-[13px] font-semibold text-emerald-800">Según el reporte de pago</span>
            <span className="text-[16px] font-bold tabular-nums text-emerald-800">{formatCurrency(fare.paidTotal)}</span>
          </div>
        )}
        <button
          type="button"
          onClick={() => setSheet('read')}
          className="flex w-full items-center gap-3 rounded-xl border-2 border-dashed px-4 py-3 text-left hover:bg-[rgba(46,117,204,0.04)] touch-manipulation"
          style={{ borderColor: `${PAY_ACCENT}88` }}
        >
          <span className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-lg text-white" style={{ backgroundColor: PAY_ACCENT }}>
            <ScanText className="h-4 w-4" />
          </span>
          <span className="min-w-0">
            <span className="block text-[14px] font-semibold text-[#37352f]">Subir captura del trabajo</span>
            <span className="block text-[12px] text-[#787774]">
              {fare?.paidTotal !== null && fare?.paidTotal !== undefined ? 'Para comparar lo pagado con lo que te tocaba' : 'La app lee la tarifa y calcula lo que te toca'}
            </span>
          </span>
        </button>
        {sheetEl}
      </section>
    )
  }

  const share = applyPlan(fare!.charges, company.fare.plan)
  const driverExpected = fare!.byDriver ? fare!.expectedDriverPay : null
  // Dueño con chofer: lo que le pone él (del reporte del chofer si ya está, si no de sus %)
  const driverSplit = driverExpected === null
    ? null
    : splitDriverPay(fare!.driverPaidLines ?? driverShareLines(fare!.charges, company.fare.driverPlan), company.fare.companyPaysExtras)
  // Chofer de un dueño: cuánto le paga el dueño y cuánto la compañía directo
  const hiredSplit = company.fare.role === 'hired' && company.fare.companyPaysExtras
    ? splitDriverPay(fare!.paidLines ?? share.lines.map(l => ({ label: l.label, amount: l.share })), true)
    : null

  return (
    <section className="rounded-xl border border-[rgba(55,53,47,0.09)]">
      <div className="space-y-3 px-4 py-3">
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-wide text-[#787774]">{owner ? 'Te pagan' : 'Te toca'}</div>
            <div className="text-[20px] font-bold tabular-nums text-[#37352f]">{fare!.expectedPay === null ? '—' : formatCurrency(fare!.expectedPay)}</div>
            <div className="text-[12px] tabular-nums text-[#787774]">de {formatCurrency(fare!.chargesTotal)} de tarifa</div>
          </div>
          {state?.kind === 'paid' ? (
            <div className="text-right">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-emerald-700">Pagaron</div>
              <div className="text-[20px] font-bold tabular-nums text-emerald-700">{formatCurrency(state.paid)}</div>
              {state.expected !== null && (Math.abs(state.diff) < 0.01
                ? <span className="inline-flex items-center gap-1 text-[12px] font-semibold text-emerald-700"><BadgeCheck className="h-3.5 w-3.5" />Cuadra</span>
                : <span className={`text-[12px] font-semibold ${state.diff < 0 ? 'text-red-600' : 'text-sky-700'}`}>{state.diff < 0 ? `${formatCurrency(-state.diff)} menos` : `${formatCurrency(state.diff)} de más`}</span>)}
            </div>
          ) : (
            <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-1 text-[11px] font-semibold text-amber-800 ring-1 ring-amber-200">
              <Hourglass className="h-3 w-3" />Esperando el reporte
            </span>
          )}
        </div>

        {driverSplit && (
          <div className="rounded-lg bg-[rgba(55,53,47,0.04)] px-3 py-2 text-[13px]">
            <div className="flex items-center justify-between gap-3">
              <span className="flex items-center gap-1.5 text-[#37352f]"><UserRound className="h-4 w-4 text-[#787774]" />Le pagas a tu chofer</span>
              <span className="text-right tabular-nums">
                <span className="font-semibold text-[#37352f]">{formatCurrency(driverSplit.fromOwner)}</span>
                {fare!.expectedPay !== null && <span className="block text-[11px] text-[#787774]">te queda {formatCurrency(round2((fare!.paidTotal ?? fare!.expectedPay) - driverSplit.fromOwner))}</span>}
              </span>
            </div>
            {driverSplit.fromCompany > 0 && (
              <p className="mt-1 text-[11px] tabular-nums text-[#787774]">{company.name} le paga a él {formatCurrency(driverSplit.fromCompany)} directo (propina, gasolina, peajes)</p>
            )}
          </div>
        )}
        {hiredSplit && hiredSplit.fromCompany > 0 && (
          <div className="grid grid-cols-2 gap-2 rounded-lg bg-[rgba(55,53,47,0.04)] px-3 py-2 text-[13px] tabular-nums">
            <div>
              <div className="text-[11px] text-[#787774]">Te paga el dueño</div>
              <div className="font-semibold text-[#37352f]">{formatCurrency(hiredSplit.fromOwner)}</div>
            </div>
            <div>
              <div className="truncate text-[11px] text-[#787774]">Te paga {company.name}</div>
              <div className="font-semibold text-[#37352f]">{formatCurrency(hiredSplit.fromCompany)}</div>
            </div>
          </div>
        )}

        <button type="button" onClick={() => lineDetail.set(open ? 'hidden' : 'shown')} aria-expanded={open} className="flex w-full items-center justify-between rounded-lg px-1 py-1 text-[12px] font-semibold text-[#787774] hover:text-[#37352f] touch-manipulation">
          {open ? 'Ocultar detalle por línea' : 'Ver detalle por línea'}
          <ChevronDown className={`h-4 w-4 transition-transform ${open ? 'rotate-180' : ''}`} />
        </button>
        {open && (
          <div className="space-y-3">
            <Lines title="Tarifa del viaje" lines={fare!.charges} />
            {/* Cada % sale del Flat Rate; tolls, parking y misceláneos, de lo que pagaste */}
            <Lines title={owner ? 'Lo que te toca' : 'Tu parte'} lines={share.lines.map(l => ({ label: l.label, amount: l.share, extra: `${percentLabel(l.percent)} de ${formatCurrency(l.amount)}` }))} />
            {fare!.paidLines && <Lines title="Lo que pagaron" lines={paidRows(fare!.paidLines)} />}
            {fare!.driverPaidLines && <Lines title="Reporte de tu chofer" lines={paidRows(fare!.driverPaidLines)} />}
            {fare!.requirements && <p className="rounded-lg bg-[rgba(55,53,47,0.03)] px-3 py-2 text-[12px] text-[#37352f]"><span className="font-semibold">Indicaciones:</span> {fare!.requirements}</p>}
          </div>
        )}
      </div>
      <div className="grid grid-cols-2 divide-x divide-[rgba(55,53,47,0.09)] border-t border-[rgba(55,53,47,0.09)]">
        <button type="button" onClick={() => setSheet('manual')} className="flex items-center justify-center gap-1.5 py-2.5 text-[13px] font-semibold text-[#37352f] hover:bg-[rgba(55,53,47,0.03)]">
          <Pencil className="h-3.5 w-3.5" /> Corregir tarifa
        </button>
        <button type="button" onClick={() => setSheet('read')} className="flex items-center justify-center gap-1.5 py-2.5 text-[13px] font-semibold text-[#37352f] hover:bg-[rgba(55,53,47,0.03)]">
          <ScanText className="h-3.5 w-3.5" /> Subir captura
        </button>
      </div>
      {sheetEl}
    </section>
  )
}
