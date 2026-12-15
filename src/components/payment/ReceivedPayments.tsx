'use client'

import { useState } from 'react'
import { BadgeCheck, ChevronRight } from 'lucide-react'
import { paymentDifference, payUnits, type JobPayment } from '@/lib/job-payments'
import { countLabel } from '@/lib/pay-companies'
import { methodLabel } from '@/lib/payment-jobs'
import { formatRange } from '@/lib/display'
import { formatKeyShort } from '@/lib/report-format'
import { formatCurrency } from '@/lib/utils'

// Pagos que ya hizo la compañía, en Cobros: del más nuevo al más viejo. Al
// tocar uno se abre para verlo o corregirlo.

/** Los que se ven antes de "Ver todos" */
const FIRST = 5

/** "4 días · 17–22 nov" */
function coverage(payment: JobPayment): string {
  const units = payUnits(payment.jobs, payment.company?.perDay ?? false)
  if (units.length === 0) return 'Sin trabajos'
  const newest = units[0].date
  const oldest = units[units.length - 1].date
  return `${countLabel(units.length, payment.company?.perDay ?? false)} · ${oldest === newest ? formatKeyShort(newest) : formatRange(oldest, newest)}`
}

function DifferencePill({ payment }: { readonly payment: JobPayment }) {
  const difference = payment.jobs.length > 0 ? paymentDifference(payment.amount, payment.jobs) : 0
  if (Math.abs(difference) < 0.005) return null
  const less = difference < 0
  return (
    <span className={`rounded-full px-1.5 py-0.5 text-[11px] font-bold tabular-nums ${less ? 'bg-red-50 text-red-700' : 'bg-blue-50 text-blue-700'}`}>
      {formatCurrency(Math.abs(difference))} {less ? 'de menos' : 'de más'}
    </span>
  )
}

interface ReceivedPaymentsProps {
  readonly payments: readonly JobPayment[]
  /** Se ven varias compañías: cada pago dice de cuál es */
  readonly showCompany: boolean
  readonly onOpen: (payment: JobPayment) => void
}

export function ReceivedPayments({ payments, showCompany, onOpen }: ReceivedPaymentsProps) {
  const [all, setAll] = useState(false)
  if (payments.length === 0) return null
  const shown = all ? payments : payments.slice(0, FIRST)
  return (
    <section className="space-y-2">
      <h3 className="px-1 text-[13px] font-bold text-ink">Pagos recibidos</h3>
      <div className="divide-y divide-ink/[0.08] overflow-hidden rounded-2xl border border-ink/[0.09] bg-white shadow-sm">
        {shown.map(payment => {
          const method = methodLabel(payment.method)
          return (
            <button
              key={payment.id}
              type="button"
              onClick={() => onOpen(payment)}
              className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-ink/[0.02] touch-manipulation"
            >
              <span className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600">
                <BadgeCheck className="h-5 w-5" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[14px] font-semibold text-ink">
                  {formatKeyShort(payment.paidOn)}{showCompany && payment.company ? ` · ${payment.company.name}` : ''}
                </span>
                <span className="block text-[12px] text-ink-2">
                  {coverage(payment)}{method ? ` · ${method}` : ''}{payment.reference ? ` · # ${payment.reference}` : ''}
                </span>
              </span>
              <span className="flex flex-shrink-0 flex-col items-end gap-0.5">
                <span className="text-[16px] font-bold tabular-nums text-emerald-700">{formatCurrency(payment.amount)}</span>
                <DifferencePill payment={payment} />
              </span>
              <ChevronRight className="h-4 w-4 flex-shrink-0 text-ink-3" />
            </button>
          )
        })}
      </div>
      {payments.length > FIRST && (
        <button type="button" onClick={() => setAll(!all)} className="w-full rounded-xl py-2 text-[13px] font-semibold text-brand hover:bg-brand/[0.05] touch-manipulation">
          {all ? 'Ver menos' : `Ver todos (${payments.length})`}
        </button>
      )}
    </section>
  )
}
