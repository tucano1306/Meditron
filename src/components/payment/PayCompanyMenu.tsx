'use client'

import { useEffect, useState } from 'react'
import { ChevronRight, Settings2, Trash2 } from 'lucide-react'
import { describePay, type PayCompany } from '@/lib/pay-companies'
import { shownColor } from '@/lib/display'
import { formatCurrency } from '@/lib/utils'
import { BottomSheet } from '../ui/BottomSheet'
import { DeleteCompanyPanel } from './DeleteCompany'

// Lo que sale al mantener presionada una compañía en «¿Para quién trabajas?»:
// configurarla o borrarla (antes de borrar dice qué se va con ella).

interface PayCompanyMenuProps {
  readonly company: PayCompany
  readonly onConfigure: () => void
  readonly onDeleted: (message: string) => void
  readonly onArchived: (message: string) => void
  readonly onClose: () => void
}

/**
 * Se abre con el dedo todavía encima de la ficha: el toque al soltarlo no la
 * cierra (cae en lo oscuro de afuera) ni elige nada
 */
const SETTLE_MS = 600

export function PayCompanyMenu({ company, onConfigure, onDeleted, onArchived, onClose }: PayCompanyMenuProps) {
  const [step, setStep] = useState<'menu' | 'delete'>('menu')
  const [settled, setSettled] = useState(false)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    const timer = setTimeout(() => setSettled(true), SETTLE_MS)
    return () => clearTimeout(timer)
  }, [])

  const facts = [company.jobCount > 0 ? `${company.jobCount} ${company.jobCount === 1 ? 'trabajo' : 'trabajos'}` : 'Sin trabajos anotados']
  if (company.pending > 0) facts.push(`Te debe ${formatCurrency(company.pending)}`)
  if (company.archived) facts.push('Archivada')

  return (
    <BottomSheet
      title={company.name}
      subtitle={describePay(company)}
      onClose={onClose}
      onBack={step === 'delete' && !busy ? () => setStep('menu') : undefined}
      locked={!settled || busy}
    >
      {step === 'menu' ? (
        <div className={`space-y-2 ${settled ? '' : 'pointer-events-none'}`}>
          <p className="flex items-center gap-2 pb-1 text-[12px] text-ink-2">
            <span className="h-2.5 w-2.5 flex-shrink-0 rounded-full" style={{ backgroundColor: shownColor(company.color) }} />
            <span className="min-w-0 truncate">{facts.join(' · ')}</span>
          </p>
          <button
            type="button"
            onClick={onConfigure}
            className="flex w-full items-center gap-3 rounded-xl border border-ink/[0.14] px-3 py-3 text-left transition-colors hover:bg-ink/[0.04] touch-manipulation"
          >
            <span className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-lg bg-ink/[0.06] text-ink">
              <Settings2 className="h-4 w-4" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-[14px] font-semibold text-ink">Configurar</span>
              <span className="block truncate text-[12px] text-ink-2">Cuánto paga, cómo y cuándo</span>
            </span>
            <ChevronRight className="h-4 w-4 flex-shrink-0 text-ink-3" />
          </button>
          <button
            type="button"
            onClick={() => setStep('delete')}
            className="flex w-full items-center gap-3 rounded-xl border border-[#fecaca] px-3 py-3 text-left transition-colors hover:bg-[#fef2f2] touch-manipulation"
          >
            <span className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-lg bg-[#fef2f2] text-[#dc2626]">
              <Trash2 className="h-4 w-4" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-[14px] font-semibold text-[#dc2626]">Borrar compañía</span>
              <span className="block truncate text-[12px] text-ink-2">Antes te dice qué se borra con ella</span>
            </span>
            <ChevronRight className="h-4 w-4 flex-shrink-0 text-ink-3" />
          </button>
        </div>
      ) : (
        <DeleteCompanyPanel
          company={company}
          onBusy={setBusy}
          onDeleted={onDeleted}
          onArchived={onArchived}
          onCancel={onClose}
        />
      )}
    </BottomSheet>
  )
}
