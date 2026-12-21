'use client'

import { entryTotal, hasPayDetail, payRows, readPaidParts, round2, type JobPayLike } from '@/lib/job-pay'
import { hourlyLine } from '@/lib/payroll-report'
import { companyOfEntry, rateFor, type Company } from '@/lib/companies'
import { CompareTable, PayDiffText } from './CompareTable'

// El pago de un trabajo Por Hora con el mismo esquema del reporte de la
// compañía, para cotejarlos lado a lado: Fixed Base Pay (horas @ tarifa),
// Drive Time, Gratuity y Trip Total. Con lo pagado anotado se ve otra columna.

export interface PayDetailEntry extends JobPayLike {
  date: string
  companyId?: string | null
  paidAmount?: number | null
  /** Su vehículo: decide la hora si la compañía tiene una por vehículo */
  vehicle?: string | null
}

/** La compañía del trabajo y su tarifa ese día (la de su vehículo), si se muestra desglosado; null si no */
export function payDetailOf(entry: PayDetailEntry, companies: readonly Company[] | null | undefined, fallbackRate: number): { rate: number; trackPaid: boolean } | null {
  const company = companies ? companyOfEntry(entry.companyId, [...companies]) : null
  if (!company?.trackPayDetail && !hasPayDetail(entry)) return null
  return {
    rate: company ? rateFor(company, entry.date.slice(0, 10), entry.vehicle) : fallbackRate,
    trackPaid: company?.trackCompanyPaid ?? true,
  }
}

interface PayDetailProps {
  readonly entry: PayDetailEntry
  /** Tarifa por hora de la compañía ese día */
  readonly rate: number
  /** La compañía anota lo que pagó en cada trabajo */
  readonly trackPaid: boolean
  /** La propina en cash puede ser la que paga la compañía y no se ha contestado */
  readonly tipPending?: boolean
}

export function PayDetail({ entry, rate, trackPaid, tipPending }: PayDetailProps) {
  const total = round2(entryTotal(entry, rate))
  const paid = trackPaid ? entry.companyPaid ?? entry.paidAmount ?? null : null
  const parts = paid === null ? null : readPaidParts(entry.paidLines)

  return (
    <div className="overflow-hidden rounded-lg bg-ink/[0.03]">
      <CompareTable lines={payRows(entry, rate, parts).map(hourlyLine)} registered={total} paid={paid} paidByLine={parts !== null} />
      {trackPaid && (
        <div className="px-2.5 py-1.5 text-left text-[12px]">
          {paid === null
            ? <span className="font-medium text-amber-700">Todavía no anotas lo que pagaron</span>
            : <PayDiffText diff={round2(paid - total)} tipPending={tipPending} />}
        </div>
      )}
    </div>
  )
}
