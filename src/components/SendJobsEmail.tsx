'use client'

// Enviar uno o varios trabajos por correo en cualquier momento (p. ej. a la
// oficina para que lo revisen): toda la información del trabajo y las capturas
// del GPS. Se abre desde el trabajo y se pueden agregar otros de la misma
// compañía. Antes de enviarlo se ve tal como va a llegar y se puede modificar.

import { useState } from 'react'
import { Camera, CheckCircle2, Eye, Loader2, Mail, Pencil, Send } from 'lucide-react'
import { formatKeyShort, formatTime12 } from '@/lib/report-format'
import { getFloridaDateComponents } from '@/lib/utils'
import type { JobEmailKind } from '@/lib/job-email'
import { EmailCopyMe, EmailMessage, EmailTo, MAX_EMAIL_JOBS, useEmailSetup, type EmailCandidate } from './email/EmailFields'
import { EmailPreview } from './email/EmailPreview'
import { BottomSheet } from './ui/BottomSheet'

export type { JobEmailKind }

/** "dom 29 nov, 3:10 PM" (hora de Florida, como el resto de la app) */
export function sentLabel(iso: string): string {
  const { year, month, day } = getFloridaDateComponents(new Date(iso))
  const key = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
  return `${formatKeyShort(key)}, ${formatTime12(iso)}`
}

/** Botón "Enviar por correo" del trabajo, con cuándo y a quién se envió la última vez */
export function SendJobsButton({ kind, jobId, emailedAt, emailedTo, onSent, className, compact = false }: {
  readonly kind: JobEmailKind
  readonly jobId: string
  readonly emailedAt?: string | null
  readonly emailedTo?: string | null
  /** Se envió: refrescar el trabajo (para que diga "Enviado") */
  readonly onSent?: () => void
  readonly className?: string
  /** Un enlace discreto debajo de otro correo (p. ej. el que pide la revisión del pago) */
  readonly compact?: boolean
}) {
  const [open, setOpen] = useState(false)
  return (
    <>
      {compact ? (
        <button type="button" onClick={() => setOpen(true)} className="flex w-full items-center justify-center gap-1.5 py-1.5 text-[12px] font-semibold text-ink-2 hover:text-ink touch-manipulation">
          <Mail className="h-3.5 w-3.5" />Enviar solo los datos del trabajo por correo
        </button>
      ) : (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className={className ?? 'flex w-full items-center gap-3 rounded-xl border border-ink/[0.16] px-4 py-3 text-left hover:bg-ink/[0.03] touch-manipulation'}
        >
          <span className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-lg bg-ink/[0.06] text-ink">
            <Mail className="h-4 w-4" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-[14px] font-semibold text-ink">Enviar por correo</span>
            <span className="block truncate text-[12px] text-ink-2">
              {emailedAt ? `Enviado ${sentLabel(emailedAt)}${emailedTo ? ` a ${emailedTo}` : ''}` : 'A la oficina, con toda la información y las capturas'}
            </span>
          </span>
          {emailedAt && <CheckCircle2 className="h-4 w-4 flex-shrink-0 text-emerald-600" aria-label="Ya se envió" />}
        </button>
      )}
      {open && (
        <SendJobsEmail
          kind={kind}
          jobId={jobId}
          onClose={() => setOpen(false)}
          onSent={onSent}
        />
      )}
    </>
  )
}

export function SendJobsEmail({ kind, jobId, onClose, onSent }: {
  readonly kind: JobEmailKind
  /** El trabajo desde el que se abrió (va marcado) */
  readonly jobId: string
  readonly onClose: () => void
  readonly onSent?: () => void
}) {
  const { setup, loadError, to, setTo } = useEmailSetup(kind, jobId)
  const [message, setMessage] = useState('')
  const [copyMe, setCopyMe] = useState(true)
  const [selected, setSelected] = useState<Set<string>>(() => new Set([jobId]))
  const [showOthers, setShowOthers] = useState(false)
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  /** El correo tal como va a llegar, antes de enviarlo */
  const [preview, setPreview] = useState<{ subject: string; html: string } | null>(null)
  const [sent, setSent] = useState<{ recipients: string[]; copiedTo: string | null; count: number } | null>(null)

  const toggle = (id: string) => setSelected(current => {
    const next = new Set(current)
    if (next.has(id)) next.delete(id)
    else if (next.size < MAX_EMAIL_JOBS) next.add(id)
    return next
  })

  const candidates = setup?.candidates ?? []
  const current = candidates.find(c => c.id === jobId)
  const others = candidates.filter(c => c.id !== jobId)
  // Los demás elegidos siempre se ven (aunque la lista esté cerrada)
  const visibleOthers = showOthers ? others : others.filter(c => selected.has(c.id))
  const count = selected.size
  const photoCount = candidates.filter(c => selected.has(c.id)).reduce((sum, c) => sum + c.photos, 0)

  /** En el orden de la lista (el servidor los ordena por hora) */
  const chosenIds = () => {
    const jobIds = candidates.filter(c => selected.has(c.id)).map(c => c.id)
    if (!jobIds.includes(jobId) && selected.has(jobId)) jobIds.unshift(jobId)
    return jobIds
  }

  /** Con `preview` el servidor arma el correo y no lo envía */
  const post = async <T,>(jobIds: readonly string[], asPreview: boolean): Promise<T> => {
    const res = await fetch('/api/job-email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind, jobIds, to, message, copyMe, ...(asPreview ? { preview: true } : {}) }),
    })
    const data = await res.json().catch(() => null)
    if (!data?.success) throw new Error(data?.error || (asPreview ? 'No se pudo preparar el correo' : 'No se pudo enviar el correo'))
    return data.data as T
  }

  const showPreview = async () => {
    setSending(true)
    setError(null)
    try {
      setPreview(await post<{ subject: string; html: string }>(chosenIds(), true))
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo preparar el correo')
    } finally {
      setSending(false)
    }
  }

  const send = async () => {
    setSending(true)
    setError(null)
    try {
      const jobIds = chosenIds()
      const data = await post<{ recipients: string[]; copiedTo: string | null }>(jobIds, false)
      setPreview(null)
      setSent({ recipients: data.recipients, copiedTo: data.copiedTo, count: jobIds.length })
      onSent?.()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo enviar el correo')
    } finally {
      setSending(false)
    }
  }

  const modify = () => {
    setError(null)
    setPreview(null)
  }

  const row = (c: EmailCandidate, pinned: boolean) => {
    const checked = selected.has(c.id)
    return (
      <label key={c.id} className={`flex cursor-pointer items-start gap-3 rounded-lg px-2.5 py-2 ${checked ? 'bg-ink/[0.05]' : 'hover:bg-ink/[0.03]'}`}>
        <input type="checkbox" checked={checked} onChange={() => toggle(c.id)} className="mt-0.5 h-4 w-4 flex-shrink-0 accent-brand" />
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1.5 text-[14px] font-semibold text-ink">
            <span className="truncate">{c.title}</span>
            {pinned && <span className="flex-shrink-0 rounded bg-ink/[0.08] px-1.5 py-0.5 text-[10px] font-semibold text-ink-2">Este</span>}
          </span>
          <span className="block text-[12px] text-ink-2">{c.detail}</span>
          {c.emailedAt && <span className="block text-[11px] text-emerald-700">Ya enviado {sentLabel(c.emailedAt)}</span>}
        </span>
        {c.photos > 0 && (
          <span className="mt-0.5 inline-flex flex-shrink-0 items-center gap-0.5 text-[11px] text-ink-2" aria-label={`${c.photos} capturas del GPS`}>
            <Camera className="h-3 w-3" />{c.photos}
          </span>
        )}
      </label>
    )
  }

  const primary = 'flex flex-1 items-center justify-center gap-2 rounded-xl bg-brand py-3 text-[15px] font-semibold text-white hover:bg-brand-dark disabled:opacity-50 touch-manipulation'
  let body: React.ReactNode
  let footer: React.ReactNode
  if (sent) {
    body = (
      <div className="py-6 text-center">
        <CheckCircle2 className="mx-auto h-10 w-10 text-emerald-600" />
        <div className="mt-3 text-[17px] font-bold text-ink">{sent.count === 1 ? 'Trabajo enviado' : `${sent.count} trabajos enviados`}</div>
        <p className="mt-1 break-words text-[13px] text-ink-2">
          A {sent.recipients.join(', ')}{sent.copiedTo ? `. Te llegó una copia a ${sent.copiedTo}.` : '.'}
        </p>
      </div>
    )
    footer = <button type="button" onClick={onClose} className={primary}>Listo</button>
  } else if (loadError) {
    body = <p className="py-6 text-center text-[14px] text-red-600">{loadError}</p>
  } else if (!setup) {
    body = <div className="flex justify-center py-10"><Loader2 className="h-6 w-6 animate-spin text-ink-3" /></div>
  } else if (!setup.configured) {
    body = <p className="py-6 text-center text-[14px] text-ink-2">El envío de correos no está configurado en el servidor de la app.</p>
  } else if (preview) {
    body = (
      <div className="space-y-3">
        <p className="text-[13px] leading-relaxed text-ink-2">Así le va a llegar a <b className="break-words text-ink">{to}</b>. Si quieres cambiar el mensaje o los trabajos, toca <b className="text-ink">Modificar</b>.</p>
        {error && <p className="text-[13px] text-red-600">{error}</p>}
        <div className="-mx-5 border-y border-ink/[0.12]">
          <div className="px-5 py-2.5 text-[13px] text-ink-2">Asunto: <span className="break-words font-semibold text-ink">{preview.subject}</span></div>
          <EmailPreview subject={preview.subject} html={preview.html} />
        </div>
      </div>
    )
    footer = (
      <>
        <button type="button" onClick={modify} disabled={sending} className="flex items-center gap-1.5 rounded-xl px-4 py-3 text-[14px] font-semibold text-ink-2 hover:bg-ink/[0.06] disabled:opacity-50"><Pencil className="h-4 w-4" />Modificar</button>
        <button type="button" onClick={() => void send()} disabled={sending} className={primary}>
          {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
          {sending ? 'Enviando…' : 'Enviar'}
        </button>
      </>
    )
  } else {
    body = (
      <div className="space-y-4">
        <EmailTo value={to} onChange={setTo} />
        <EmailMessage value={message} onChange={setMessage} placeholder="Ej: Por favor revisen este trabajo, el cliente pidió una parada extra." />

        <div>
          <div className="flex items-center justify-between">
            <span className="text-[12px] font-semibold text-ink">Trabajos</span>
            <span className="text-[11px] text-ink-2">{count} {count === 1 ? 'elegido' : 'elegidos'}</span>
          </div>
          <div className="mt-1 space-y-0.5">
            {current && row(current, true)}
            {visibleOthers.map(c => row(c, false))}
          </div>
          {others.length > 0 && (
            <button
              type="button"
              onClick={() => setShowOthers(v => !v)}
              className="mt-1 px-2.5 text-[13px] font-semibold text-ink underline underline-offset-2 touch-manipulation"
            >
              {showOthers ? 'Ocultar los otros trabajos' : `Agregar otros trabajos (${others.length})`}
            </button>
          )}
        </div>

        <EmailCopyMe checked={copyMe} onChange={setCopyMe} email={setup.senderEmail} />

        <p className="text-[12px] text-ink-2">
          Va toda la información {count === 1 ? 'del trabajo' : 'de cada trabajo'}
          {photoCount > 0 ? ` y ${photoCount === 1 ? 'la captura' : `las ${photoCount} capturas`} del GPS.` : '.'}
          {' '}Antes de enviarlo lo ves tal como va a llegar.
        </p>
        {error && <p className="text-[13px] text-red-600">{error}</p>}
      </div>
    )
    footer = (
      <button type="button" onClick={() => void showPreview()} disabled={sending || count === 0 || !to.trim()} className={primary}>
        {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Eye className="h-4 w-4" />}
        {sending ? 'Preparando el correo…' : 'Ver el correo antes de enviar'}
      </button>
    )
  }

  return (
    <BottomSheet
      title="Enviar por correo"
      subtitle={count === 1 ? 'Los datos del trabajo y las capturas del GPS' : `${count} trabajos con sus datos y capturas`}
      stacked
      wide
      locked={sending}
      onClose={onClose}
      onBack={preview && !sent ? modify : undefined}
      footer={footer}
    >
      {body}
    </BottomSheet>
  )
}
