import { TriangleAlert } from 'lucide-react'
import { paidLine, type PayFault } from '@/lib/pay-faults'
import { formatCurrency } from '@/lib/utils'

// Lo que la compañía pagó por debajo de lo acordado en un trabajo: cada falla
// con lo que pagaron, lo que es y cuánto falta.

export function FaultList({ faults, title = 'No cumple lo acordado' }: { readonly faults: readonly PayFault[]; readonly title?: string }) {
  if (faults.length === 0) return null
  return (
    <div className="rounded-lg bg-red-50 px-3 py-2.5 text-red-900">
      <span className="flex items-center gap-1.5 text-[12px] font-bold"><TriangleAlert className="h-3.5 w-3.5" />{title}</span>
      <ul className="mt-1.5 space-y-2">
        {faults.map(fault => (
          <li key={fault.kind} className="text-[12px] leading-snug">
            <span className="flex items-baseline justify-between gap-3 text-[13px] font-semibold">
              <span className="min-w-0">{fault.name}</span>
              <span className="flex-shrink-0 tabular-nums">−{formatCurrency(fault.missing)}</span>
            </span>
            <span className="mt-0.5 block">{paidLine(fault)}</span>
            <span className="block">Acordado: {fault.due}</span>
            {fault.why && <span className="mt-0.5 block font-semibold text-amber-800">{fault.why}</span>}
          </li>
        ))}
      </ul>
    </div>
  )
}
