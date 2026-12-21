'use client'

import { useEffect, useRef, useState } from 'react'
import { CheckCircle2, Loader2, Mail } from 'lucide-react'
import { missingIn, type ReviewedJob } from '@/lib/reviewed-pay'
import { formatCurrency } from '@/lib/utils'
import { sendJson } from '../fare/shared'
import { sentLabel } from '../SendJobsEmail'
import { ReviewEmailSheet } from './ReviewEmailSheet'

// Pedir desde el mismo trabajo que la compañía revise su pago: abre el correo
// de revisión (en inglés, con ticket, la cuenta y las fotos) con este trabajo
// ya puesto. Se ve completo antes de enviarlo y se puede modificar. Si ya se
// pidió, dice con qué ticket y sirve para mandar el recordatorio.

interface ReviewEmailButtonProps {
  readonly companyId: string
  readonly companyName: string
  readonly jobId: string
  /** Se envió: refrescar el trabajo */
  readonly onSent?: () => void
  /** El correo se abrió o se cerró encima */
  readonly onOpenChange?: (open: boolean) => void
}

type Loaded = { ok: true; job: ReviewedJob } | { ok: false; error: string }

/** Lo que dice debajo del título: si ya se pidió, lo que falta o qué lleva el correo */
function hintOf(loaded: Loaded | null): string {
  if (loaded === null) return 'En inglés, con ticket y fotos'
  if (!loaded.ok) return `${loaded.error}. Toca para intentar otra vez`
  const { job } = loaded
  if (job.asked) return `${job.emailedAt ? `Enviado ${sentLabel(job.emailedAt)}` : 'Ya se envió'} · puedes verlo y mandar un recordatorio`
  const missing = missingIn([job])
  return missing > 0 ? `Faltan ${formatCurrency(missing)}: lo ves y lo modificas antes de enviarlo` : 'En inglés, con ticket y fotos: lo ves y lo modificas antes de enviarlo'
}

export function ReviewEmailButton({ companyId, companyName, jobId, onSent, onOpenChange }: ReviewEmailButtonProps) {
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [open, setOpen] = useState(false)
  /** Para cargar el trabajo otra vez (después de enviar o si falló) */
  const [reload, setReload] = useState(0)
  /** Se tocó mientras cargaba: el correo se abre en cuanto llega el trabajo */
  const waiting = useRef(false)
  const openChange = useRef(onOpenChange)
  useEffect(() => { openChange.current = onOpenChange })

  useEffect(() => {
    let active = true
    void sendJson<ReviewedJob>(`/api/companies/${companyId}/reviewed?jobId=${encodeURIComponent(jobId)}`, 'GET').then(result => {
      if (!active) return
      setLoaded(result.ok ? { ok: true, job: result.data } : { ok: false, error: result.error })
      const tapped = waiting.current
      waiting.current = false
      if (result.ok && tapped) { setOpen(true); openChange.current?.(true) }
    })
    return () => { active = false }
  }, [companyId, jobId, reload])

  const job = loaded?.ok ? loaded.job : null
  const asked = job?.asked === true
  const show = (next: boolean) => { setOpen(next); openChange.current?.(next) }
  const tap = () => {
    if (job) { show(true); return }
    waiting.current = true
    // Si falló, se intenta otra vez
    if (loaded) { setLoaded(null); setReload(n => n + 1) }
  }

  return (
    <>
      <button
        type="button"
        onClick={tap}
        aria-busy={loaded === null}
        className="flex w-full items-center gap-3 rounded-xl border border-ink/[0.16] bg-white px-4 py-3 text-left hover:bg-ink/[0.03] touch-manipulation"
      >
        <span className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-lg bg-brand-soft text-brand">
          {loaded === null ? <Loader2 className="h-4 w-4 animate-spin" /> : <Mail className="h-4 w-4" />}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[14px] font-semibold text-ink">{asked ? `Revisión pedida${job?.ticket ? ` · Ticket #${job.ticket}` : ''}` : 'Pedir revisión del pago por correo'}</span>
          <span className={`block text-[12px] leading-snug ${loaded && !loaded.ok ? 'text-red-600' : 'text-ink-2'}`}>{hintOf(loaded)}</span>
        </span>
        {asked && <CheckCircle2 className="h-4 w-4 flex-shrink-0 text-emerald-600" aria-label="Ya se pidió" />}
      </button>
      {open && job && (
        <ReviewEmailSheet
          companyId={companyId}
          companyName={companyName}
          jobs={[job]}
          fromJob
          onClose={() => show(false)}
          onSent={() => { setReload(n => n + 1); onSent?.() }}
        />
      )}
    </>
  )
}
