'use client'

import { useState } from 'react'
import { HandCoins, ScanText } from 'lucide-react'
import { formatCurrency } from '@/lib/utils'
import type { PayCompany } from '@/lib/pay-companies'
import type { PaymentJob } from '@/lib/payment-jobs'
import { PAY_ACCENT } from '../payment/shared'
import { FareImportSheet } from './FareImportSheet'
import { PayrollImportSheet } from './PayrollImportSheet'

// Las dos cosas que se hacen con una compañía de % del viaje: subir cada
// trabajo (la captura) y, cuando pagan, subir el reporte de pago. Solo se ve
// cuando la compañía elegida paga así.

interface FareActionsProps {
  readonly company: PayCompany
  /** Se guardó un trabajo o se aplicó un pago */
  readonly onChanged: (message: string, job?: PaymentJob) => void
}

export function FareActions({ company, onChanged }: FareActionsProps) {
  const [open, setOpen] = useState<'job' | 'payroll' | null>(null)
  const owner = company.fare?.role === 'owner'

  return (
    <section className="rounded-2xl border border-[rgba(55,53,47,0.09)] bg-white p-3 shadow-sm">
      <div className="flex items-center gap-2 px-1 pb-2.5">
        <span className="h-2.5 w-2.5 flex-shrink-0 rounded-full" style={{ backgroundColor: company.color }} />
        <span className="min-w-0 flex-1 truncate text-[13px] font-semibold text-[#37352f]">{company.name}</span>
        {company.pending > 0 && (
          <span className="flex-shrink-0 text-[12px] tabular-nums text-amber-700">
            {owner ? 'Te deben' : 'Por cobrar'} <b>{formatCurrency(company.pending)}</b>
          </span>
        )}
      </div>
      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          onClick={() => setOpen('job')}
          className="flex flex-col items-center gap-1.5 rounded-xl py-3.5 text-white transition-transform active:scale-[0.98] touch-manipulation"
          style={{ backgroundColor: PAY_ACCENT }}
        >
          <ScanText className="h-5 w-5" />
          <span className="text-[14px] font-semibold">Subir trabajo</span>
          <span className="text-[11px] opacity-85">Captura del viaje</span>
        </button>
        <button
          type="button"
          onClick={() => setOpen('payroll')}
          className="flex flex-col items-center gap-1.5 rounded-xl border border-[rgba(55,53,47,0.16)] py-3.5 text-[#37352f] transition-transform hover:bg-[rgba(55,53,47,0.03)] active:scale-[0.98] touch-manipulation"
        >
          <HandCoins className="h-5 w-5 text-[#0f7b6c]" />
          <span className="text-[14px] font-semibold">Me pagaron</span>
          <span className="text-[11px] text-[#787774]">Reporte de pago</span>
        </button>
      </div>

      {open === 'job' && (
        <FareImportSheet
          company={company}
          onClose={() => setOpen(null)}
          onSaved={(job, message) => { setOpen(null); onChanged(message, job) }}
        />
      )}
      {open === 'payroll' && (
        <PayrollImportSheet
          company={company}
          onClose={() => setOpen(null)}
          onApplied={message => onChanged(message)}
        />
      )}
    </section>
  )
}
