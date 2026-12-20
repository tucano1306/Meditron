'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { Mail } from 'lucide-react'
import { missingIn, toAsk, type ReviewedJob, type ReviewedPay } from '@/lib/reviewed-pay'
import { formatCurrency } from '@/lib/utils'
import { sendJson } from '../fare/shared'
import { JobNumber } from '../JobNumber'
import { plural } from '../OwedBanner'
import { FaultList } from './FaultList'
import { ReviewEmailSheet } from './ReviewEmailSheet'
import { keepSheets } from './sheet-photos'

// Recién guardado el reporte: los trabajos que no cumplen lo acordado con la
// compañía y el botón para pedirle que los revise.

export interface SavedJob {
  readonly id: string
  readonly companyId: string
  readonly companyName: string
  /** Las fotos de las hojas donde sale */
  readonly sheets: readonly File[]
}

interface AskProps {
  readonly onAsked: () => void
  /** El correo se abrió o se cerró encima */
  readonly onOpenChange: (open: boolean) => void
}

/** El aviso de una compañía, con sus trabajos que no cumplen y el correo */
function CompanyAsk({ companyId, companyName, saved, onAsked, onOpenChange }: AskProps & {
  readonly companyId: string
  readonly companyName: string
  readonly saved: readonly SavedJob[]
}) {
  const [jobs, setJobs] = useState<ReviewedJob[]>([])
  const [asking, setAsking] = useState(false)
  const [asked, setAsked] = useState(false)
  const key = saved.map(job => job.id).join(',')
  const savedRef = useRef(saved)
  useEffect(() => { savedRef.current = saved })

  useEffect(() => {
    let active = true
    const sheets = new Map(savedRef.current.map(job => [job.id, job.sheets]))
    void sendJson<ReviewedPay>(`/api/companies/${companyId}/reviewed`, 'GET').then(result => {
      if (!result.ok || !active) return
      const found = result.data.jobs.filter(job => sheets.has(job.id) && job.faults.length > 0)
      // La hoja es la prueba: se queda con ellos para cuando se pida la revisión
      if (found.length > 0) void keepSheets(found.map(job => ({ id: job.id, sheets: sheets.get(job.id) ?? [] })))
      setJobs(toAsk(found))
    })
    return () => { active = false }
  }, [companyId, key])

  if (jobs.length === 0) return null
  const show = (open: boolean) => { setAsking(open); onOpenChange(open) }

  return (
    <>
      <section className="rounded-xl border border-ink/[0.12] p-3">
        <h3 className="text-[14px] font-bold text-ink">{plural(jobs.length, 'trabajo no cumple', 'trabajos no cumplen')} lo acordado: faltan {formatCurrency(missingIn(jobs))}</h3>
        <ul className="mt-2 space-y-3">
          {jobs.map(job => (
            <li key={job.id} className="space-y-1">
              {job.jobNumber && <JobNumber value={job.jobNumber} className="text-ink" />}
              <FaultList faults={job.faults} />
            </li>
          ))}
        </ul>
        {asked ? (
          <p className="mt-3 text-center text-[13px] font-semibold text-emerald-700">Revisión pedida por correo</p>
        ) : (
          <button type="button" onClick={() => show(true)} className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl bg-brand-soft py-3 text-[14px] font-semibold text-brand hover:brightness-95 touch-manipulation">
            <Mail className="h-4 w-4" />Pedir revisión por correo
          </button>
        )}
      </section>
      {asking && <ReviewEmailSheet companyId={companyId} companyName={companyName} jobs={jobs} onClose={() => show(false)} onSent={() => { setAsked(true); onAsked() }} />}
    </>
  )
}

export function ReviewAsk({ jobs, onAsked, onOpenChange }: AskProps & { readonly jobs: readonly SavedJob[] }) {
  const companies = useMemo(() => {
    const groups = new Map<string, SavedJob[]>()
    for (const job of jobs) groups.set(job.companyId, [...(groups.get(job.companyId) ?? []), job])
    return [...groups]
  }, [jobs])
  return <>{companies.map(([id, saved]) => <CompanyAsk key={id} companyId={id} companyName={saved[0].companyName} saved={saved} onAsked={onAsked} onOpenChange={onOpenChange} />)}</>
}
