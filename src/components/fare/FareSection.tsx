'use client'

import { useState } from 'react'
import { BadgeCheck, ChevronDown, Hourglass, Pencil, ScanText, UserRound } from 'lucide-react'
import {
  applyPlan, driverShareLines, fareState, parkingTopUp, percentLabel, round2, splitDriverPay, storedParkingFloor, type PaidLine, type PlanLine, type ShareLine,
} from '@/lib/fare-share'
import { formatCurrency } from '@/lib/utils'
import type { PayCompany } from '@/lib/pay-companies'
import type { PaymentJob } from '@/lib/payment-jobs'
import { fareCompareLines } from '@/lib/payroll-report'
import { storedChoice } from '@/hooks/storedChoice'
import { CompareTable } from '../CompareTable'
import { PAY_ACCENT } from '../payment/shared'
import { PayrollReportSheet } from '../payment/lazy'
import { ReportFillButton } from '../payroll/ReportFillButton'
import { FareImportSheet } from './FareImportSheet'
import { HIRED_REPORT_HINT } from './shared'

// Tarifa y pago de un trabajo de una compañía de % del viaje, dentro del
// detalle del trabajo: lo que tocaba, lo que pagaron y la diferencia. Con
// parking garantizado (el «Parking fijo por trabajo» de la compañía), la
// tarifa dice lo que pagaste y lo que te toca cuenta el mínimo.

/** El detalle por línea se ve siempre; si el usuario lo oculta, queda oculto */
const lineDetail = storedChoice<'shown' | 'hidden'>('meditron_fare_line_detail', ['shown', 'hidden'], 'shown')

function Lines({ title, lines }: { readonly title: string; readonly lines: readonly { label: string; amount: number; extra?: string }[] }) {
  return (
    <div>
      <div className="px-1 pb-1 text-[11px] font-semibold uppercase tracking-wide text-ink-3">{title}</div>
      <div className="divide-y divide-ink/[0.06] rounded-lg bg-ink/[0.03] px-3">
        {lines.map((line, i) => (
          <div key={i} className="flex items-center justify-between gap-3 py-1.5 text-[13px]">
            <span className="min-w-0 truncate text-ink">{line.label}</span>
            <span className="flex-shrink-0 tabular-nums text-ink">
              {line.extra && <span className="mr-1.5 text-[11px] text-ink-3">{line.extra}</span>}
              {formatCurrency(line.amount)}
            </span>
          </div>
        ))}
      </div>
    </div>
  )
}

/** Lo que te toca y lo que pagaron de cada línea, con el esquema del reporte de pago */
function PaidCompare({ job, plan, parkingFloor }: { readonly job: PaymentJob; readonly plan: readonly PlanLine[]; readonly parkingFloor: number | null }) {
  const fare = job.fare
  if (!fare?.paidLines || fare.paidTotal === null) return null
  return (
    <div>
      <div className="px-1 pb-1 text-[11px] font-semibold uppercase tracking-wide text-ink-3">Como en el reporte de pago</div>
      <div className="overflow-hidden rounded-lg bg-ink/[0.03]">
        <CompareTable
          lines={fareCompareLines(fare.charges, plan, fare.paidLines, parkingFloor)}
          registered={fare.charges.length > 0 ? fare.expectedPay : null}
          paid={fare.paidTotal}
        />
      </div>
    </div>
  )
}

const paidRows = (lines: readonly PaidLine[]) => lines.map(l => ({ label: l.label, amount: l.amount, extra: l.percent === null ? undefined : percentLabel(l.percent) }))

/** "70% de $99.00"; el parking garantizado: "pagaste $4.00" (el mínimo lo explica la nota de abajo) */
const shareDetail = (line: ShareLine) => (line.floor === undefined
  ? `${percentLabel(line.percent)} de ${formatCurrency(line.amount)}`
  : `pagaste ${formatCurrency(line.amount)}`)

interface FareSectionProps {
  readonly job: PaymentJob
  readonly company: PayCompany | undefined
  /** El trabajo se abrió desde la revisión del reporte: no se ofrece leerlo otra vez */
  readonly fromReport?: boolean
  /** Se guardó la tarifa: refresca el trabajo */
  readonly onChanged: (message: string) => void
}

export function FareSection({ job, company, fromReport = false, onChanged }: FareSectionProps) {
  const [sheet, setSheet] = useState<'read' | 'manual' | 'report' | null>(null)
  const open = lineDetail.useChoice() === 'shown'
  if (!company?.fare) return null
  const fare = job.fare
  const hasCharges = Boolean(fare && fare.charges.length > 0)
  const state = fare ? fareState(fare) : null
  const owner = company.fare.role === 'owner'

  // Con la foto del reporte la app llena lo que pagaron (solo en un trabajo terminado)
  const reportButton = job.closedAt !== null && !fromReport && <ReportFillButton jobId={job.id} filled={Boolean(fare?.reconciledAt)} onClick={() => setSheet('report')} />

  const sheetEl = sheet === 'report' ? (
    <PayrollReportSheet
      companyId={company.id}
      companyName={company.name}
      focus={{ id: job.id, jobNumber: job.jobNumber }}
      stacked
      hint={company.fare.role === 'hired' ? HIRED_REPORT_HINT : undefined}
      onClose={() => setSheet(null)}
      onApplied={onChanged}
    />
  ) : sheet && (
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
        <PaidCompare job={job} plan={company.fare.plan} parkingFloor={null} />
        <button
          type="button"
          onClick={() => setSheet('read')}
          className="flex w-full items-center gap-3 rounded-xl border-2 border-dashed px-4 py-3 text-left hover:bg-brand/[0.04] touch-manipulation"
          style={{ borderColor: `${PAY_ACCENT}88` }}
        >
          <span className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-lg text-white" style={{ backgroundColor: PAY_ACCENT }}>
            <ScanText className="h-4 w-4" />
          </span>
          <span className="min-w-0">
            <span className="block text-[14px] font-semibold text-ink">Subir captura del trabajo</span>
            <span className="block text-[12px] text-ink-2">
              {fare?.paidTotal !== null && fare?.paidTotal !== undefined ? 'Para comparar lo pagado con lo que te tocaba' : 'La app lee la tarifa y calcula lo que te toca'}
            </span>
          </span>
        </button>
        {reportButton}
        {sheetEl}
      </section>
    )
  }

  // Parking garantizado, si lo que te toca guardado ya lo cuenta (así todo cuadra con el total)
  const parkingFloor = storedParkingFloor(fare!.charges, company.fare.plan, company.fare.parkingFloor, fare!.expectedPay)
  const share = applyPlan(fare!.charges, company.fare.plan, parkingFloor)
  const topUp = parkingTopUp(fare!.charges, company.fare.plan, parkingFloor)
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
    <div className="space-y-2">
      <section className="rounded-xl border border-ink/[0.09]">
        <div className="space-y-3 px-4 py-3">
          <div className="flex items-start justify-between gap-3">
            <div>
              <div className="text-[11px] font-semibold uppercase tracking-wide text-ink-2">{owner ? 'Te pagan' : 'Te toca'}</div>
              <div className="text-[20px] font-bold tabular-nums text-ink">{fare!.expectedPay === null ? '—' : formatCurrency(fare!.expectedPay)}</div>
              <div className="text-[12px] tabular-nums text-ink-2">
                de {formatCurrency(fare!.chargesTotal)} de tarifa
                {topUp > 0 && <span className="block font-semibold text-emerald-700">+{formatCurrency(topUp)} del parking garantizado</span>}
              </div>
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
            <div className="rounded-lg bg-ink/[0.04] px-3 py-2 text-[13px]">
              <div className="flex items-center justify-between gap-3">
                <span className="flex items-center gap-1.5 text-ink"><UserRound className="h-4 w-4 text-ink-2" />Le pagas a tu chofer</span>
                <span className="text-right tabular-nums">
                  <span className="font-semibold text-ink">{formatCurrency(driverSplit.fromOwner)}</span>
                  {fare!.expectedPay !== null && <span className="block text-[11px] text-ink-2">te queda {formatCurrency(round2((fare!.paidTotal ?? fare!.expectedPay) - driverSplit.fromOwner))}</span>}
                </span>
              </div>
              {driverSplit.fromCompany > 0 && (
                <p className="mt-1 text-[11px] tabular-nums text-ink-2">{company.name} le paga a él {formatCurrency(driverSplit.fromCompany)} directo (propina, gasolina, peajes)</p>
              )}
            </div>
          )}
          {hiredSplit && hiredSplit.fromCompany > 0 && (
            <div className="grid grid-cols-2 gap-2 rounded-lg bg-ink/[0.04] px-3 py-2 text-[13px] tabular-nums">
              <div>
                <div className="text-[11px] text-ink-2">Te paga el dueño</div>
                <div className="font-semibold text-ink">{formatCurrency(hiredSplit.fromOwner)}</div>
              </div>
              <div>
                <div className="truncate text-[11px] text-ink-2">Te paga {company.name}</div>
                <div className="font-semibold text-ink">{formatCurrency(hiredSplit.fromCompany)}</div>
              </div>
            </div>
          )}

          <button type="button" onClick={() => lineDetail.set(open ? 'hidden' : 'shown')} aria-expanded={open} className="flex w-full items-center justify-between rounded-lg px-1 py-1 text-[12px] font-semibold text-ink-2 hover:text-ink touch-manipulation">
            {open ? 'Ocultar detalle por línea' : 'Ver detalle por línea'}
            <ChevronDown className={`h-4 w-4 transition-transform ${open ? 'rotate-180' : ''}`} />
          </button>
          {open && (
            <div className="space-y-3">
              <Lines title="Tarifa del viaje" lines={fare!.charges} />
              {/* Cada % sale del Flat Rate; tolls, parking y misceláneos, de lo que pagaste */}
              <Lines title={owner ? 'Lo que te toca' : 'Tu parte'} lines={share.lines.map(l => ({ label: l.label, amount: l.share, extra: shareDetail(l) }))} />
              {topUp > 0 && (
                <p className="rounded-lg bg-emerald-50 px-3 py-2 text-[12px] text-emerald-800">
                  {company.name} paga mínimo {formatCurrency(company.fare.parkingFloor ?? 0)} de parking por viaje (si pagas más, te paga todo). En la tarifa queda lo que pagaste.
                </p>
              )}
              <PaidCompare job={job} plan={company.fare.plan} parkingFloor={parkingFloor} />
              {fare!.driverPaidLines && <Lines title="Reporte de tu chofer" lines={paidRows(fare!.driverPaidLines)} />}
              {fare!.requirements && <p className="rounded-lg bg-ink/[0.03] px-3 py-2 text-[12px] text-ink"><span className="font-semibold">Indicaciones:</span> {fare!.requirements}</p>}
            </div>
          )}
        </div>
        <div className="grid grid-cols-2 divide-x divide-ink/[0.09] border-t border-ink/[0.09]">
          <button type="button" onClick={() => setSheet('manual')} className="flex items-center justify-center gap-1.5 py-2.5 text-[13px] font-semibold text-ink hover:bg-ink/[0.03]">
            <Pencil className="h-3.5 w-3.5" /> Corregir tarifa
          </button>
          <button type="button" onClick={() => setSheet('read')} className="flex items-center justify-center gap-1.5 py-2.5 text-[13px] font-semibold text-ink hover:bg-ink/[0.03]">
            <ScanText className="h-3.5 w-3.5" /> Subir captura
          </button>
        </div>
      </section>
      {reportButton}
      {sheetEl}
    </div>
  )
}
