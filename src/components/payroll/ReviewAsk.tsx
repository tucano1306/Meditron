'use client'

import { useEffect, useMemo, useState } from 'react'
import { Mail } from 'lucide-react'
import { missingIn, toAsk, type ReviewedJob, type ReviewedPay } from '@/lib/reviewed-pay'
import { formatCurrency } from '@/lib/utils'
import { sendJson } from '../fare/shared'
import { JobNumber } from '../JobNumber'
import { plural } from '../OwedBanner'
import { FaultList } from './FaultList'
import { ReviewEmailSheet } from './ReviewEmailSheet'

// Recién guardado el reporte: los trabajos que no cumplen lo acordado con la
// compañía y el botón para pedirle que los revise.

export interface SavedJob {
  readonly id: string
  readonly companyId: string
  readonly companyName: string
}

interface AskProps {
  readonly onAsked: () => void
  /** El correo se abrió o se cerró encima */
  readonly onOpenChange: (open: boolean) => void
}

/** El aviso de una compañía, con sus trabajos que no cumplen y el correo */
function CompanyAsk({ companyId, companyName, ids, onAsked, onOpenChange }: AskProps & {
  readonly companyId: string
  readonly companyName: string
  readonly ids: readonly string[]
}) {
  const [jobs, setJobs] = useState<ReviewedJob[]>([])
  const [asking, setAsking] = useState(false)
  const [asked, setAsked] = useState(false)
  const key = ids.join(',')

  useEffect(() => {
    let active = true
    const saved = new Set(key.split(','))
    void sendJson<ReviewedPay>(`/api/companies/${companyId}/reviewed`, 'GET').then(result => {
      if (active && result.ok) setJobs(toAsk(result.data.jobs).filter(job => saved.has(job.id)))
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
    const groups = new Map<string, { name: string; ids: string[] }>()
    for (const job of jobs) {
      const group = groups.get(job.companyId)
      groups.set(job.companyId, { name: job.companyName, ids: [...(group?.ids ?? []), job.id] })
    }
    return [...groups]
  }, [jobs])
  return <>{companies.map(([id, { name, ids }]) => <CompanyAsk key={id} companyId={id} companyName={name} ids={ids} onAsked={onAsked} onOpenChange={onOpenChange} />)}</>
}
