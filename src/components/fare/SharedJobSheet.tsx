'use client'

import { useState } from 'react'
import { ChevronRight, Share2 } from 'lucide-react'
import type { PayCompany } from '@/lib/pay-companies'
import type { PaymentJob } from '@/lib/payment-jobs'
import { BottomSheet } from '../ui/BottomSheet'
import { FareImportSheet } from '@/components/payment/lazy'
import { shownColor } from '@/lib/display'

// La captura que llega por el menú «Compartir» del teléfono (la del trabajo en
// Driver Anywhere u otra app de despacho) se abre en «Agregar trabajo» de la
// compañía que paga un % del viaje y se lee sola. Va a la compañía elegida si
// paga así, o a la única que paga así; si hay varias, se pregunta de cuál es:
// nunca se adivina (lo de una compañía no se mezcla con otra).

/** Las compañías cuyos trabajos se leen de la captura: las que pagan un % del viaje */
export function fareCompaniesOf(companies: readonly PayCompany[]): PayCompany[] {
  return companies.filter(c => c.payType === 'fare_share' && c.fare && !c.archived)
}

interface SharedJobSheetProps {
  /** Las capturas compartidas ([]: no llegaron, se eligen a mano) */
  readonly files: readonly File[]
  readonly companies: readonly PayCompany[]
  /** La compañía elegida en Por Pago */
  readonly selectedId: string | null
  readonly onClose: () => void
  readonly onSaved: (job: PaymentJob, message: string) => void
}

export function SharedJobSheet({ files, companies, selectedId, onClose, onSaved }: SharedJobSheetProps) {
  const options = fareCompaniesOf(companies)
  const [picked, setPicked] = useState<string | null>(() => {
    if (options.some(c => c.id === selectedId)) return selectedId
    return options.length === 1 ? options[0].id : null
  })
  const company = options.find(c => c.id === picked) ?? null

  if (company) return <FareImportSheet company={company} initialFiles={files} onClose={onClose} onSaved={onSaved} />

  return (
    <BottomSheet title="Captura compartida" subtitle={files.length > 1 ? `${files.length} capturas` : undefined} onClose={onClose}>
      {options.length === 0 ? (
        <div className="space-y-3">
          <p className="flex items-start gap-2 text-[14px] text-ink">
            <Share2 className="mt-0.5 h-4 w-4 flex-shrink-0 text-ink-3" />
            <span>La captura de un trabajo se lee para las compañías que pagan un % del viaje, y ninguna de tus compañías paga así.</span>
          </p>
          <p className="text-[13px] text-ink-2">Agrega el trabajo con «Agregar trabajo», escribiendo la hora y el pago.</p>
          <button type="button" onClick={onClose} className="w-full rounded-xl bg-brand px-4 py-3 text-[14px] font-semibold text-white touch-manipulation">
            Entendido
          </button>
        </div>
      ) : (
        <div className="space-y-2">
          <p className="text-[14px] font-semibold text-ink">¿De qué compañía es este trabajo?</p>
          {options.map(option => (
            <button
              key={option.id}
              type="button"
              onClick={() => setPicked(option.id)}
              className="flex w-full items-center gap-3 rounded-xl border border-ink/[0.12] bg-white px-4 py-3 text-left shadow-sm hover:bg-ink/[0.03] touch-manipulation"
            >
              <span className="h-3 w-3 flex-shrink-0 rounded-full" style={{ backgroundColor: shownColor(option.color) }} aria-hidden />
              <span className="min-w-0 flex-1 truncate text-[15px] font-semibold text-ink">{option.name}</span>
              <ChevronRight className="h-4 w-4 flex-shrink-0 text-ink-3" />
            </button>
          ))}
        </div>
      )}
    </BottomSheet>
  )
}
