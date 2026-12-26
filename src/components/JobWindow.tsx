'use client'

import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Loader2 } from 'lucide-react'
import { companyOfEntry, rateFor } from '@/lib/companies'
import type { PayCompany } from '@/lib/pay-companies'
import type { PaymentJob } from '@/lib/payment-jobs'
import type { SheetPay } from '@/lib/agreed-pay'
import type { JobMode } from '@/lib/payroll-report'
import { useCompanies } from '@/hooks/useCompanies'
import type { ModalEntry } from './EntryDetailModal'
import { EntryDetailModal } from './lazy'
import { PaymentJobSheet } from './payment/lazy'
import { sendJson } from './fare/shared'
import { notify } from './ui/SaveNotice'

// Uno de tus trabajos, de cualquiera de los dos modos, abierto por su id desde
// una lista que no lo tiene entero (la revisión del reporte, la gasolina por
// trabajo): se mira o se corrige y al cerrarlo sigues donde ibas. Cada trabajo
// se abre en su modo y con su compañía.

export interface JobRef {
  readonly mode: JobMode
  readonly id: string
}

type Loaded = { mode: 'hourly'; entry: ModalEntry } | { mode: 'payment'; job: PaymentJob; companies: PayCompany[] }

const GONE = 'Este trabajo ya no está en la app'

async function loadJob({ mode, id }: JobRef): Promise<Loaded | string> {
  const key = encodeURIComponent(id)
  if (mode === 'hourly') {
    const found = await sendJson<ModalEntry[]>(`/api/entries?id=${key}`, 'GET')
    if (!found.ok) return found.error
    return found.data[0] ? { mode, entry: found.data[0] } : GONE
  }
  const [job, companies] = await Promise.all([
    sendJson<PaymentJob>(`/api/payment/jobs/${key}`, 'GET'),
    sendJson<PayCompany[]>('/api/payment/companies', 'GET'),
  ])
  if (!job.ok) return job.status === 404 ? GONE : job.error
  return companies.ok ? { mode, job: job.data, companies: companies.data } : companies.error
}

export interface JobWindowProps {
  readonly job: JobRef
  /** Lo que dice la hoja de ese trabajo: su tarjeta lo muestra junto a lo tuyo */
  readonly sheet?: SheetPay | null
  readonly onClose: () => void
  /** Se corrigió algo del trabajo */
  readonly onChanged: (message: string) => void
  /** Lo que dice el botón para volver (por defecto, a la revisión del reporte) */
  readonly backLabel?: string
  /** Encima de la revisión del reporte: con el botón para volver a ella y sin abrir otro reporte desde el trabajo */
  readonly fromReport?: boolean
}

export function JobWindow({ job, sheet, onClose, onChanged, backLabel, fromReport = false }: JobWindowProps) {
  const { mode, id } = job
  const companies = useCompanies()
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const closeRef = useRef(onClose)
  useEffect(() => { closeRef.current = onClose })

  useEffect(() => {
    let active = true
    loadJob({ mode, id }).then(result => {
      if (!active) return
      if (typeof result !== 'string') { setLoaded(result); return }
      notify(result, 'error')
      closeRef.current()
    })
    return () => { active = false }
  }, [mode, id])

  if (loaded?.mode === 'payment') {
    return <PaymentJobSheet mode={{ kind: 'view', job: loaded.job }} companies={loaded.companies} fromReport={fromReport} onClose={onClose} onChanged={onChanged} />
  }
  if (loaded?.mode === 'hourly' && companies) {
    const company = companyOfEntry(loaded.entry.companyId, companies)
    return (
      <EntryDetailModal
        entry={loaded.entry}
        hourlyRate={company ? rateFor(company, loaded.entry.date.slice(0, 10), loaded.entry.vehicle) : undefined}
        fromReport={fromReport}
        sheet={sheet}
        backLabel={backLabel}
        onClose={onClose}
        onUpdate={() => onChanged('Trabajo actualizado')}
      />
    )
  }
  return createPortal(
    <dialog open aria-label="Abriendo tu trabajo" className="fixed inset-0 z-[10000] m-0 flex h-full max-h-none w-full max-w-none items-center justify-center border-0 bg-transparent p-0">
      <button type="button" aria-label="Cerrar" className="absolute inset-0 bg-black/50" onClick={onClose} />
      <span className="relative flex items-center gap-2 rounded-2xl bg-white px-4 py-3 text-[13px] font-semibold text-ink shadow-xl"><Loader2 className="h-4 w-4 animate-spin text-brand" />Abriendo tu trabajo…</span>
    </dialog>,
    document.body,
  )
}
