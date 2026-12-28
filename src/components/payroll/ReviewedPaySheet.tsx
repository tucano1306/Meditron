'use client'

import { useState } from 'react'
import { Camera, Check, ChevronDown, ChevronRight, FileScan, Mail, RotateCcw } from 'lucide-react'
import type { Company } from '@/lib/companies'
import { formatRange } from '@/lib/display'
import { capitalize, payFrequencyOf, periodWords } from '@/lib/pay-schedule'
import { vehicleLabel } from '@/lib/payment-jobs'
import { formatKeyShort } from '@/lib/report-format'
import { byPeriod, missingIn, toAsk, type ReviewedJob, type ReviewedPay, type ReviewedPeriod } from '@/lib/reviewed-pay'
import { formatCurrency } from '@/lib/utils'
import { sendJson } from '../fare/shared'
import { JobNumber } from '../JobNumber'
import { plural } from '../OwedBanner'
import { BottomSheet } from '../ui/BottomSheet'
import { notify } from '../ui/SaveNotice'
import { FaultList } from './FaultList'
import { ReportJobWindow } from './ReportJobWindow'
import { ReviewEmailSheet } from './ReviewEmailSheet'
import { ReviewTickets } from './ReviewTickets'

// Lo que llevas para cobrar: los trabajos revisados con el reporte, por periodo
// de pago, con lo que no cumple lo acordado primero. Al recibir el pago se
// marcan como cobrados y salen de la cuenta. Regla de seguridad: solo se marca
// cobrado el que tiene guardada la foto de su hoja del reporte.

interface ReviewedPaySheetProps {
  readonly company: Company
  readonly data: ReviewedPay
  /** Lo nuevo después de marcar (o desmarcar) cobrados */
  readonly onData: (data: ReviewedPay) => void
  /** Cambió un trabajo: hay que leer todo otra vez */
  readonly onChanged: () => void
  readonly onClose: () => void
}

function JobRow({ job, onOpen }: { readonly job: ReviewedJob; readonly onOpen: () => void }) {
  return (
    <button type="button" onClick={onOpen} className="flex w-full items-center gap-3 py-2.5 text-left hover:bg-ink/[0.03] touch-manipulation">
      <span className="min-w-0 flex-1">
        {job.jobNumber ? <JobNumber value={job.jobNumber} className="text-ink" /> : <span className="text-[14px] font-semibold text-ink">Sin número</span>}
        <span className="block text-[12px] text-ink-2">{[formatKeyShort(job.date), vehicleLabel(job.vehicle)].filter(Boolean).join(' · ')}</span>
        {job.sheetPhotos === 0 && !job.collected && (
          <span className="mt-0.5 flex items-center gap-1 text-[11px] font-semibold text-amber-800"><Camera className="h-3 w-3" />Falta la foto de su hoja</span>
        )}
      </span>
      <span className="flex-shrink-0 text-[15px] font-bold tabular-nums text-ink">{formatCurrency(job.paid)}</span>
      <ChevronRight className="h-4 w-4 flex-shrink-0 text-ink-4" />
    </button>
  )
}

/** Un periodo de pago con sus trabajos y el botón para marcarlo cobrado (o deshacerlo) */
function PeriodCard({ company, group, collected, busy, onOpen, onMark }: {
  readonly company: Company
  readonly group: ReviewedPeriod
  readonly collected: boolean
  readonly busy: boolean
  readonly onOpen: (jobId: string) => void
  readonly onMark: (jobs: readonly ReviewedJob[], collected: boolean) => void
}) {
  const noun = capitalize(periodWords(payFrequencyOf(company, group.start)).noun)
  // Solo se cobra con la foto de su hoja: los que no la tienen se quedan por cobrar
  const ready = collected ? group.jobs : group.jobs.filter(job => job.sheetPhotos > 0)
  const withoutPhoto = group.jobs.length - ready.length
  return (
    <section className="rounded-2xl border border-ink/[0.12] px-3.5">
      <div className="flex items-baseline justify-between gap-3 border-b border-ink/[0.08] py-2.5">
        <h4 className="text-[13px] font-semibold text-ink-2">{noun} {formatRange(group.start, group.end)}</h4>
        <span className="text-[15px] font-bold tabular-nums text-ink">{formatCurrency(group.total)}</span>
      </div>
      <div className="divide-y divide-ink/[0.07]">{group.jobs.map(job => <JobRow key={job.id} job={job} onOpen={() => onOpen(job.id)} />)}</div>
      {ready.length > 0 && (
        <button
          type="button"
          disabled={busy}
          onClick={() => onMark(ready, !collected)}
          className="mb-3 mt-1 flex w-full items-center justify-center gap-1.5 rounded-xl bg-ink/[0.05] py-2.5 text-[13px] font-semibold text-ink hover:bg-ink/[0.09] disabled:opacity-50 touch-manipulation"
        >
          {collected ? <><RotateCcw className="h-4 w-4" />Volver a por cobrar</> : <><Check className="h-4 w-4" /><span>Ya {ready.length === 1 ? 'lo' : 'los'} cobré</span>{withoutPhoto > 0 && <span className="tabular-nums">({ready.length})</span>}</>}
        </button>
      )}
      {withoutPhoto > 0 && (
        <p className="mb-3 mt-1 flex items-start gap-1.5 text-[12px] leading-snug text-amber-800" data-needs-sheet-photo>
          <Camera className="mt-0.5 h-3.5 w-3.5 flex-shrink-0" />
          {withoutPhoto === 1 ? 'Uno no tiene la foto de su hoja del reporte: ábrelo y pónsela para cobrarlo.' : `${withoutPhoto} no tienen la foto de su hoja del reporte: ábrelos y pónsela para cobrarlos.`}
        </p>
      )}
    </section>
  )
}

export function ReviewedPaySheet({ company, data, onData, onChanged, onClose }: ReviewedPaySheetProps) {
  const [openJob, setOpenJob] = useState<string | null>(null)
  const [asking, setAsking] = useState(false)
  const [busy, setBusy] = useState(false)
  const [showCollected, setShowCollected] = useState(data.jobs.length === 0)

  const faulty = data.jobs.filter(job => job.faults.length > 0)
  const pending = toAsk(data.jobs)
  const missing = missingIn(data.jobs)

  const mark = async (jobs: readonly ReviewedJob[], collected: boolean) => {
    setBusy(true)
    const result = await sendJson<ReviewedPay>(`/api/companies/${company.id}/reviewed`, 'PATCH', { jobIds: jobs.map(job => job.id), collected })
    setBusy(false)
    if (!result.ok) { notify(result.error, 'error'); return }
    onData(result.data)
    if (collected) setShowCollected(true)
    const done = jobs.length === 1 ? 'marcado como cobrado' : 'marcados como cobrados'
    notify(`${plural(jobs.length, 'trabajo', 'trabajos')} ${collected ? done : 'de vuelta en por cobrar'}`)
  }

  const periods = (jobs: readonly ReviewedJob[], collected: boolean) => (
    <div className="mt-2 space-y-3">
      {byPeriod(jobs).map(group => (
        <PeriodCard key={group.start} company={company} group={group} collected={collected} busy={busy} onOpen={setOpenJob} onMark={(list, value) => void mark(list, value)} />
      ))}
    </div>
  )

  return (
    <BottomSheet title="Lo que llevas para cobrar" subtitle={company.name} wide locked={busy || asking || openJob !== null} onClose={onClose}>
      <div className="space-y-5">
        <section className="card-night rounded-2xl p-4">
          <div className="text-[12px] font-semibold text-white/80">Revisado con el reporte de pago</div>
          <div className="mt-0.5 text-[34px] font-bold leading-none tabular-nums">{formatCurrency(data.total)}</div>
          <div className="mt-2 text-[13px] text-white/85">
            {plural(data.jobs.length, 'trabajo', 'trabajos')}{missing > 0 ? ` · con lo que falta serían ${formatCurrency(data.total + missing)}` : ''}
          </div>
        </section>

        {data.jobs.length === 0 && (
          <p className="flex items-start gap-2 text-[13px] text-ink-2"><FileScan className="mt-0.5 h-4 w-4 flex-shrink-0" />No te queda nada revisado por cobrar. Al guardar otro reporte de pago, sus trabajos aparecen aquí.</p>
        )}

        {faulty.length > 0 && (
          <section>
            <h3 className="text-[15px] font-bold text-ink">No cumplen lo acordado <span className="font-semibold text-ink-3">{faulty.length}</span></h3>
            <ul className="mt-2 space-y-3">
              {faulty.map(job => (
                <li key={job.id} className="rounded-2xl border border-ink/[0.12] px-3.5 pb-3.5">
                  <JobRow job={job} onOpen={() => setOpenJob(job.id)} />
                  <FaultList faults={job.faults} title={job.faults.some(fault => fault.sure) ? undefined : 'Para comprobar'} />
                  {job.asked && <p className="mt-2 flex items-center gap-1.5 text-[12px] font-semibold text-emerald-700"><Check className="h-3.5 w-3.5" />Ya pediste su revisión{job.ticket === null ? '' : ` · Ticket #${job.ticket}`}</p>}
                </li>
              ))}
            </ul>
            <button type="button" onClick={() => setAsking(true)} className={`mt-3 flex w-full items-center justify-center gap-2 rounded-xl py-3 text-[15px] font-semibold touch-manipulation ${pending.length > 0 ? 'bg-brand-gradient text-white shadow-hero hover:brightness-110' : 'bg-ink/[0.05] text-ink hover:bg-ink/[0.09]'}`}>
              <Mail className="h-4 w-4" />Pedir revisión por correo
            </button>
          </section>
        )}

        {faulty.length === 0 && data.jobs.length > 0 && (
          <section className="rounded-2xl border border-ink/[0.12] p-3.5">
            <p className="text-[13px] leading-snug text-ink-2">La app no ve nada que no cumpla lo acordado. Si algo de un trabajo está mal, pide la revisión y escribe qué.</p>
            <button type="button" onClick={() => setAsking(true)} className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl bg-ink/[0.05] py-3 text-[15px] font-semibold text-ink hover:bg-ink/[0.09] touch-manipulation">
              <Mail className="h-4 w-4" />Pedir revisión por correo
            </button>
          </section>
        )}

        <ReviewTickets tickets={data.tickets} onOpenJob={setOpenJob} />

        {data.jobs.length > 0 && (
          <section>
            <h3 className="text-[15px] font-bold text-ink">Por cobrar</h3>
            {periods(data.jobs, false)}
          </section>
        )}

        {data.collected.length > 0 && (
          <section>
            <button type="button" aria-expanded={showCollected} onClick={() => setShowCollected(open => !open)} className="flex w-full items-center justify-between gap-2 py-1 text-left text-[15px] font-bold text-ink touch-manipulation">
              <span>Ya cobrados <span className="font-semibold text-ink-3">{data.collected.length}</span></span>
              <ChevronDown className={`h-4 w-4 text-ink-3 transition-transform ${showCollected ? 'rotate-180' : ''}`} />
            </button>
            {showCollected && periods(data.collected, true)}
          </section>
        )}
      </div>

      {openJob && <ReportJobWindow job={{ mode: 'hourly', id: openJob }} backLabel="Volver a lo que llevas para cobrar" onClose={() => setOpenJob(null)} onChanged={onChanged} />}
      {asking && <ReviewEmailSheet companyId={company.id} companyName={company.name} jobs={faulty} setupJobId={data.jobs[0]?.id} onClose={() => setAsking(false)} onSent={onChanged} />}
    </BottomSheet>
  )
}
