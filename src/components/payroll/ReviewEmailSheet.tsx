'use client'

import { useState } from 'react'
import { CheckCircle2, Loader2, Send } from 'lucide-react'
import { round2 } from '@/lib/job-pay'
import { paidLine, type FaultKind, type PayFault } from '@/lib/pay-faults'
import { formatKeyShort } from '@/lib/report-format'
import type { ReviewedJob } from '@/lib/reviewed-pay'
import { formatCurrency } from '@/lib/utils'
import { EmailCopyMe, EmailMessage, EmailTo, MAX_EMAIL_JOBS, useEmailSetup } from '../email/EmailFields'
import { ErrorBox, primaryButton, sendJson } from '../fare/shared'
import { JobNumber } from '../JobNumber'
import { plural } from '../OwedBanner'
import { PAY_ACCENT } from '../payment/shared'
import { sentLabel } from '../SendJobsEmail'
import { BottomSheet } from '../ui/BottomSheet'

// Pedir a la compañía que revise lo que pagó por debajo de lo acordado: eliges
// qué pedir de cada trabajo y sale un correo con lo pagado, lo acordado y la
// diferencia. La cuenta la hace el servidor con los trabajos guardados.

interface ReviewEmailSheetProps {
  readonly companyId: string
  readonly companyName: string
  /** Los trabajos con algo que no cumple lo acordado */
  readonly jobs: readonly ReviewedJob[]
  readonly onClose: () => void
  /** Se envió: cada trabajo queda con la revisión pedida */
  readonly onSent: () => void
}

const keyOf = (jobId: string, kind: FaultKind) => `${jobId}:${kind}`

/** De entrada, lo que la app tiene claro y todavía no has pedido */
function firstChoice(jobs: readonly ReviewedJob[]): Set<string> {
  const ready = jobs.filter(job => !job.asked && job.faults.some(fault => fault.sure)).slice(0, MAX_EMAIL_JOBS)
  return new Set(ready.flatMap(job => job.faults.filter(fault => fault.sure).map(fault => keyOf(job.id, fault.kind))))
}

function FaultOption({ fault, checked, onChange }: { readonly fault: PayFault; readonly checked: boolean; readonly onChange: () => void }) {
  return (
    <label className={`flex cursor-pointer items-start gap-3 rounded-lg px-2.5 py-2 touch-manipulation ${checked ? 'bg-ink/[0.05]' : 'hover:bg-ink/[0.03]'}`}>
      <input type="checkbox" checked={checked} onChange={onChange} className="mt-0.5 h-5 w-5 flex-shrink-0 accent-brand" />
      <span className="min-w-0 flex-1 text-[12px] leading-snug text-ink-2">
        <span className="flex items-baseline justify-between gap-3 text-[14px] font-semibold text-ink">
          <span className="min-w-0">{fault.name}</span>
          <span className="flex-shrink-0 tabular-nums">{formatCurrency(fault.missing)}</span>
        </span>
        <span className="mt-0.5 block">{paidLine(fault)}</span>
        <span className="block">Acordado: {fault.due}</span>
        {fault.why && <span className="mt-0.5 block font-semibold text-amber-800">{fault.why}</span>}
      </span>
    </label>
  )
}

export function ReviewEmailSheet({ companyId, companyName, jobs, onClose, onSent }: ReviewEmailSheetProps) {
  // La lista con la que se abrió: al enviar se actualiza la de atrás y aquí no debe cambiar
  const [list] = useState(jobs)
  const { setup, loadError, to, setTo } = useEmailSetup('hourly', list[0].id)
  const [chosen, setChosen] = useState<ReadonlySet<string>>(() => firstChoice(list))
  const [message, setMessage] = useState('')
  const [copyMe, setCopyMe] = useState(true)
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [sent, setSent] = useState<{ recipients: string[]; copiedTo: string | null } | null>(null)

  const review = list
    .map(job => ({ jobId: job.id, faults: job.faults.filter(fault => chosen.has(keyOf(job.id, fault.kind))) }))
    .filter(({ faults }) => faults.length > 0)
  const total = round2(review.flatMap(({ faults }) => faults).reduce((sum, fault) => sum + fault.missing, 0))
  const tooMany = review.length > MAX_EMAIL_JOBS

  const toggle = (key: string) => setChosen(current => {
    const next = new Set(current)
    if (!next.delete(key)) next.add(key)
    return next
  })

  const send = async () => {
    setSending(true)
    setError(null)
    const response = await sendJson<{ recipients: string[]; copiedTo: string | null }>('/api/job-email', 'POST', {
      kind: 'hourly', companyId, to, message, copyMe,
      review: review.map(({ jobId, faults }) => ({ jobId, kinds: faults.map(fault => fault.kind) })),
    })
    setSending(false)
    if (!response.ok) { setError(response.error); return }
    setSent(response.data)
    onSent()
  }

  let body: React.ReactNode
  let footer: React.ReactNode
  if (sent) {
    body = (
      <div className="py-4 text-center">
        <CheckCircle2 className="mx-auto h-10 w-10 text-emerald-600" />
        <div className="mt-3 text-[17px] font-bold text-ink">Revisión pedida</div>
        <p className="mt-1 break-words text-[13px] text-ink-2">
          A {sent.recipients.join(', ')}{sent.copiedTo ? `. Te llegó una copia a ${sent.copiedTo}.` : '.'} {review.length === 1 ? 'El trabajo queda' : `Los ${review.length} trabajos quedan`} con la corrección pendiente hasta que la marques resuelta.
        </p>
      </div>
    )
    footer = <button type="button" onClick={onClose} className={primaryButton} style={{ backgroundColor: PAY_ACCENT }}>Listo</button>
  } else if (loadError) {
    body = <p className="py-6 text-center text-[14px] text-red-600">{loadError}</p>
  } else if (!setup) {
    body = <div className="flex justify-center py-10"><Loader2 className="h-6 w-6 animate-spin text-ink-3" /></div>
  } else if (!setup.configured) {
    body = <p className="py-6 text-center text-[14px] text-ink-2">El envío de correos no está configurado en el servidor de la app.</p>
  } else {
    body = (
      <div className="space-y-4">
        <EmailTo value={to} onChange={setTo} />
        <section>
          <h3 className="text-[12px] font-semibold text-ink">Qué pides que revisen</h3>
          <ul className="mt-1 space-y-3">
            {list.map(job => (
              <li key={job.id} className="rounded-xl border border-ink/[0.12] p-2">
                <div className="flex flex-wrap items-baseline gap-x-2 px-2.5 pt-1 text-[12px] text-ink-2">
                  {job.jobNumber ? <JobNumber value={job.jobNumber} className="text-ink" /> : <b className="text-[14px] text-ink">Sin número</b>}
                  {formatKeyShort(job.date)}
                </div>
                {job.asked && <div className="px-2.5 text-[12px] font-semibold text-emerald-700">Ya pediste su revisión{job.emailedAt ? ` · ${sentLabel(job.emailedAt)}` : ''}</div>}
                <div className="mt-1 space-y-1">
                  {job.faults.map(fault => (
                    <FaultOption key={fault.kind} fault={fault} checked={chosen.has(keyOf(job.id, fault.kind))} onChange={() => toggle(keyOf(job.id, fault.kind))} />
                  ))}
                </div>
              </li>
            ))}
          </ul>
        </section>
        <EmailMessage value={message} onChange={setMessage} placeholder="Ej: Gracias por revisarlo antes del próximo pago." />
        <p className="rounded-xl bg-ink/[0.04] px-3 py-2.5 text-[12px] leading-relaxed text-ink-2">
          El correo pide revisar el pago y trae, de cada trabajo, su número, su fecha y una tabla con lo pagado, lo acordado y la diferencia. Si pides driving time, también van tu nota y las capturas del GPS.
        </p>
        <EmailCopyMe checked={copyMe} onChange={setCopyMe} email={setup.senderEmail} />
        {tooMany && <ErrorBox text={`Se pueden pedir hasta ${MAX_EMAIL_JOBS} trabajos por correo`} />}
        {error && <ErrorBox text={error} />}
      </div>
    )
    footer = (
      <button type="button" onClick={() => void send()} disabled={sending || review.length === 0 || tooMany || !to.trim()} className={primaryButton} style={{ backgroundColor: PAY_ACCENT }}>
        {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
        {sending ? 'Enviando…' : review.length === 0 ? 'Elige qué pedir' : `Pedir revisión de ${formatCurrency(total)}`}
      </button>
    )
  }

  return (
    <BottomSheet title="Pedir revisión por correo" subtitle={`${companyName} · ${plural(list.length, 'trabajo', 'trabajos')}`} stacked wide locked={sending} onClose={onClose} footer={footer}>
      {body}
    </BottomSheet>
  )
}
