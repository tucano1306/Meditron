'use client'

import { useState } from 'react'
import { HandCoins, ScanText } from 'lucide-react'
import { FARE_ROLE_SHORT } from '@/lib/fare-share'
import type { PayCompany } from '@/lib/pay-companies'
import type { PaymentJob } from '@/lib/payment-jobs'
import { PAY_ACCENT } from '../payment/shared'
import { HIRED_REPORT_HINT } from './shared'
import { isUnfinished, useReportDraft } from '../payroll/report-draft'
// Las hojas se abren al tocar: su código se baja aparte
import { FareImportSheet, PayrollImportSheet, PayrollReportSheet } from '@/components/payment/lazy'

// Las dos cosas que se hacen con una compañía de % del viaje: subir cada
// trabajo (la captura) y, cuando pagan, subir el reporte de pago. Solo se ve
// cuando la compañía elegida paga así.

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
    <section className="rounded-2xl border border-ink/[0.09] bg-white p-3 shadow-sm">
      <div className="flex items-center gap-2 px-1 pb-2.5">
        <span className="h-2.5 w-2.5 flex-shrink-0 rounded-full" style={{ backgroundColor: company.color }} />
        <span className="min-w-0 flex-1 truncate text-[13px] font-semibold text-ink">{company.name}</span>
        <span className="flex-shrink-0 text-[12px] text-ink-2">{FARE_ROLE_SHORT[company.fare?.role ?? 'driver']}</span>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          data-guide="add-job"
          onClick={() => setOpen('job')}
          className="flex flex-col items-center gap-1.5 rounded-xl py-3.5 text-white transition-transform active:scale-[0.98] touch-manipulation"
          style={{ backgroundColor: PAY_ACCENT }}
        >
          <ScanText className="h-5 w-5" />
          <span className="text-[14px] font-semibold">Agregar trabajo</span>
          <span className="text-[11px] opacity-85">Captura o a mano</span>
        </button>
        <button
          type="button"
          data-guide="fare-paid"
          onClick={() => setOpen('report')}
          className="flex flex-col items-center gap-1.5 rounded-xl border border-ink/[0.16] py-3.5 text-ink transition-transform hover:bg-ink/[0.03] active:scale-[0.98] touch-manipulation"
        >
          <HandCoins className="h-5 w-5 text-emerald-600" />
          <span className="text-[14px] font-semibold">Me pagaron</span>
          <span className="text-[11px] text-ink-2">{resuming ? 'Seguir tu revisión' : 'Reporte o a mano'}</span>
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
