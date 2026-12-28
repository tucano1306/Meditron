'use client'

import { useState } from 'react'
import { ChevronRight, HandCoins } from 'lucide-react'
import { FARE_ROLE_SHORT } from '@/lib/fare-share'
import type { PayCompany } from '@/lib/pay-companies'
import type { PaymentJob } from '@/lib/payment-jobs'
import { AddJobButton } from '../payment/AddJobButton'
import { HIRED_REPORT_HINT } from './shared'
import { isUnfinished, useReportDraft } from '../payroll/report-draft'
// Las hojas se abren al tocar: su código se baja aparte
import { FareImportSheet, PayrollImportSheet, PayrollReportSheet } from '@/components/payment/lazy'
import { shownColor } from '@/lib/display'

// Las dos cosas que se hacen con una compañía de % del viaje: subir cada
// trabajo (la captura) y, cuando pagan, subir el reporte de pago. Solo se ve
// cuando la compañía elegida paga así. «Agregar trabajo», lo de cada viaje,
// va grande, verde y se mueve; «Me pagaron», blanco con su ícono verde debajo.
// Sin caja alrededor (estilo «Fintech moderna»): la compañía va arriba, chiquita.

interface FareActionsProps {
  readonly company: PayCompany
  /** Se guardó un trabajo o se aplicó un pago */
  readonly onChanged: (message: string, job?: PaymentJob) => void
}

export function FareActions({ company, onChanged }: FareActionsProps) {
  const [open, setOpen] = useState<'job' | 'report' | 'manual' | 'driver' | null>(null)
  const withDriver = company.fare?.role === 'owner' && company.fare.hasDriver
  /** Hay una revisión a medias de esta compañía: al abrir se sigue con ella */
  const reportDraft = useReportDraft()
  const resuming = reportDraft?.companyId === company.id && isUnfinished(reportDraft)

  return (
    <section>
      <div className="flex items-center gap-2 px-1 pb-2.5">
        <span className="h-2.5 w-2.5 flex-shrink-0 rounded-full" style={{ backgroundColor: shownColor(company.color) }} />
        <span className="min-w-0 flex-1 truncate text-[13px] font-semibold text-ink">{company.name}</span>
        <span className="flex-shrink-0 text-[12px] text-ink-2">{FARE_ROLE_SHORT[company.fare?.role ?? 'driver']}</span>
      </div>
      <div className="space-y-2.5">
        <AddJobButton capture onClick={() => setOpen('job')} />
        <button
          type="button"
          data-guide="fare-paid"
          onClick={() => setOpen('report')}
          className="flex w-full items-center gap-3 rounded-2xl border border-ink/[0.09] bg-white px-4 py-3 text-left shadow-sm transition-transform active:scale-[0.98] touch-manipulation"
        >
          <span className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-[14px] bg-emerald-100 text-emerald-700">
            <HandCoins className="h-6 w-6" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-[16px] font-bold leading-tight text-ink">Me pagaron</span>
            {resuming
              ? <span className="mt-0.5 block truncate text-[12.5px] font-semibold text-amber-700">Seguir tu revisión</span>
              : <span className="mt-0.5 block truncate text-[12.5px] text-ink-2">Con la foto del reporte</span>}
          </span>
          <ChevronRight className="h-5 w-5 flex-shrink-0 text-ink-3" />
        </button>
      </div>

      {open === 'job' && (
        <FareImportSheet
          company={company}
          onClose={() => setOpen(null)}
          onSaved={(job, message) => { setOpen(null); onChanged(message, job) }}
        />
      )}
      {open === 'report' && (
        <PayrollReportSheet
          companyId={company.id}
          companyName={company.name}
          hint={company.fare?.role === 'hired' ? HIRED_REPORT_HINT : undefined}
          onManual={() => setOpen('manual')}
          onDriverReport={withDriver ? () => setOpen('driver') : undefined}
          onClose={() => setOpen(null)}
          onApplied={message => onChanged(message)}
        />
      )}
      {(open === 'manual' || open === 'driver') && (
        <PayrollImportSheet
          company={company}
          start={open}
          onBack={() => setOpen('report')}
          onClose={() => setOpen(null)}
          onApplied={message => onChanged(message)}
        />
      )}
    </section>
  )
}
