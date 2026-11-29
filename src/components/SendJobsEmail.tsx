'use client'

// Enviar uno o varios trabajos por correo en cualquier momento (p. ej. a la
// oficina para que lo revisen): toda la información del trabajo y las capturas
// del GPS. Se abre desde el trabajo y se pueden agregar otros de la misma compañía.

import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { Camera, CheckCircle2, Loader2, Mail, Send, X } from 'lucide-react'
import { formatKeyShort, formatTime12 } from '@/lib/report-format'
import { getFloridaDateComponents } from '@/lib/utils'

export type JobEmailKind = 'hourly' | 'payment'

interface Candidate {
  id: string
  date: string
  title: string
  detail: string
  photos: number
  emailedAt: string | null
}

interface Setup {
  configured: boolean
  recipients: string[]
  senderEmail: string
  candidates: Candidate[]
}

const MAX_JOBS = 20
const MAX_MESSAGE = 1000

/** "dom 29 nov, 3:10 PM" (hora de Florida, como el resto de la app) */
export function sentLabel(iso: string): string {
  const { year, month, day } = getFloridaDateComponents(new Date(iso))
  const key = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
  return `${formatKeyShort(key)}, ${formatTime12(iso)}`
}

/** Botón "Enviar por correo" del trabajo, con cuándo y a quién se envió la última vez */
export function SendJobsButton({ kind, jobId, emailedAt, emailedTo, onSent, className }: {
  readonly kind: JobEmailKind
  readonly jobId: string
  readonly emailedAt?: string | null
  readonly emailedTo?: string | null
  /** Se envió: refrescar el trabajo (para que diga "Enviado") */
  readonly onSent?: () => void
  readonly className?: string
}) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={className ?? 'flex w-full items-center gap-3 rounded-xl border border-[rgba(55,53,47,0.16)] px-4 py-3 text-left hover:bg-[rgba(55,53,47,0.03)] touch-manipulation'}
      >
        <span className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-lg bg-[rgba(55,53,47,0.06)] text-[#37352f]">
          <Mail className="h-4 w-4" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[14px] font-semibold text-[#37352f]">Enviar por correo</span>
          <span className="block truncate text-[12px] text-[#787774]">
            {emailedAt ? `Enviado ${sentLabel(emailedAt)}${emailedTo ? ` a ${emailedTo}` : ''}` : 'A la oficina, con toda la información y las capturas'}
          </span>
        </span>
        {emailedAt && <CheckCircle2 className="h-4 w-4 flex-shrink-0 text-emerald-600" aria-label="Ya se envió" />}
      </button>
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
  const [setup, setSetup] = useState<Setup | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [to, setTo] = useState('')
  const [message, setMessage] = useState('')
  const [copyMe, setCopyMe] = useState(true)
  const [selected, setSelected] = useState<Set<string>>(() => new Set([jobId]))
  const [showOthers, setShowOthers] = useState(false)
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [sent, setSent] = useState<{ recipients: string[]; copiedTo: string | null; count: number } | null>(null)

  useEffect(() => {
    let cancelled = false
    fetch(`/api/job-email?kind=${kind}&jobId=${encodeURIComponent(jobId)}`)
      .then(res => res.json())
      .then(data => {
        if (cancelled) return
        if (!data.success) { setLoadError(data.error || 'No se pudo preparar el correo'); return }
        setSetup(data.data)
        setTo((data.data.recipients as string[]).join(', '))
      })
      .catch(() => { if (!cancelled) setLoadError('Sin conexión: no se pudo preparar el correo') })
    return () => { cancelled = true }
  }, [kind, jobId])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.stopPropagation()
      onClose()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [onClose])

  const toggle = (id: string) => setSelected(current => {
    const next = new Set(current)
    if (next.has(id)) next.delete(id)
    else if (next.size < MAX_JOBS) next.add(id)
    return next
  })

  const candidates = setup?.candidates ?? []
  const current = candidates.find(c => c.id === jobId)
  const others = candidates.filter(c => c.id !== jobId)
  // Los demás elegidos siempre se ven (aunque la lista esté cerrada)
  const visibleOthers = showOthers ? others : others.filter(c => selected.has(c.id))
  const count = selected.size
  const photoCount = candidates.filter(c => selected.has(c.id)).reduce((sum, c) => sum + c.photos, 0)

  const send = async () => {
    setSending(true)
    setError(null)
    try {
      // En el orden de la lista (el servidor los ordena por hora)
      const jobIds = candidates.filter(c => selected.has(c.id)).map(c => c.id)
      if (!jobIds.includes(jobId) && selected.has(jobId)) jobIds.unshift(jobId)
      const res = await fetch('/api/job-email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind, jobIds, to, message, copyMe }),
      })
      const data = await res.json().catch(() => null)
      if (!data?.success) throw new Error(data?.error || 'No se pudo enviar el correo')
      setSent({ recipients: data.data.recipients, copiedTo: data.data.copiedTo, count: jobIds.length })
      onSent?.()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo enviar el correo')
    } finally {
      setSending(false)
    }
  }

  const row = (c: Candidate, pinned: boolean) => {
    const checked = selected.has(c.id)
    return (
      <label key={c.id} className={`flex cursor-pointer items-start gap-3 rounded-lg px-2.5 py-2 ${checked ? 'bg-[rgba(55,53,47,0.05)]' : 'hover:bg-[rgba(55,53,47,0.03)]'}`}>
        <input type="checkbox" checked={checked} onChange={() => toggle(c.id)} className="mt-0.5 h-4 w-4 flex-shrink-0 accent-[#37352f]" />
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1.5 text-[14px] font-semibold text-[#37352f]">
            <span className="truncate">{c.title}</span>
            {pinned && <span className="flex-shrink-0 rounded bg-[rgba(55,53,47,0.08)] px-1.5 py-0.5 text-[10px] font-semibold text-[#787774]">Este</span>}
          </span>
          <span className="block text-[12px] text-[#787774]">{c.detail}</span>
          {c.emailedAt && <span className="block text-[11px] text-emerald-700">Ya enviado {sentLabel(c.emailedAt)}</span>}
        </span>
        {c.photos > 0 && (
          <span className="mt-0.5 inline-flex flex-shrink-0 items-center gap-0.5 text-[11px] text-[#787774]" aria-label={`${c.photos} capturas del GPS`}>
            <Camera className="h-3 w-3" />{c.photos}
          </span>
        )}
      </label>
    )
  }

  const input = 'mt-1 w-full rounded-lg border border-[rgba(55,53,47,0.16)] bg-white px-3 py-2.5 text-[#37352f] placeholder:text-[#b4b4b0] focus:border-[#37352f] focus:outline-none'

  let body: React.ReactNode
  if (sent) {
    body = (
      <div className="py-6 text-center">
        <CheckCircle2 className="mx-auto h-10 w-10 text-emerald-600" />
        <div className="mt-3 text-[17px] font-bold text-[#37352f]">{sent.count === 1 ? 'Trabajo enviado' : `${sent.count} trabajos enviados`}</div>
        <p className="mt-1 break-words text-[13px] text-[#787774]">
          A {sent.recipients.join(', ')}{sent.copiedTo ? `. Te llegó una copia a ${sent.copiedTo}.` : '.'}
        </p>
        <button type="button" onClick={onClose} className="mt-5 w-full rounded-xl bg-[#37352f] py-3 text-[15px] font-semibold text-white hover:bg-[#2f2d28] touch-manipulation">
          Listo
        </button>
      </div>
    )
  } else if (loadError) {
    body = <p className="py-6 text-center text-[14px] text-red-600">{loadError}</p>
  } else if (!setup) {
    body = <div className="flex justify-center py-10"><Loader2 className="h-6 w-6 animate-spin text-[#9b9a97]" /></div>
  } else if (!setup.configured) {
    body = <p className="py-6 text-center text-[14px] text-[#787774]">El envío de correos no está configurado en el servidor de la app.</p>
  } else {
    body = (
      <div className="space-y-4">
        <div>
          <label htmlFor="job-email-to" className="text-[12px] font-semibold text-[#37352f]">Para</label>
          <input
            id="job-email-to"
            type="email"
            inputMode="email"
            autoComplete="email"
            multiple
            value={to}
            onChange={e => setTo(e.target.value)}
            placeholder="oficina@compania.com"
            className={input}
            style={{ fontSize: '16px' }}
          />
          <p className="mt-1 text-[11px] text-[#9b9a97]">Varios correos separados por coma. Quedan guardados para la próxima vez.</p>
        </div>

        <div>
          <label htmlFor="job-email-message" className="text-[12px] font-semibold text-[#37352f]">
            Mensaje <span className="font-normal text-[#9b9a97]">(opcional)</span>
          </label>
          <textarea
            id="job-email-message"
            value={message}
            maxLength={MAX_MESSAGE}
            rows={3}
            onChange={e => setMessage(e.target.value)}
            placeholder="Ej: Por favor revisen este trabajo, el cliente pidió una parada extra."
            className={`${input} resize-none`}
            style={{ fontSize: '16px' }}
          />
        </div>

        <div>
          <div className="flex items-center justify-between">
            <span className="text-[12px] font-semibold text-[#37352f]">Trabajos</span>
            <span className="text-[11px] text-[#787774]">{count} {count === 1 ? 'elegido' : 'elegidos'}</span>
          </div>
          <div className="mt-1 space-y-0.5">
            {current && row(current, true)}
            {visibleOthers.map(c => row(c, false))}
          </div>
          {others.length > 0 && (
            <button
              type="button"
              onClick={() => setShowOthers(v => !v)}
              className="mt-1 px-2.5 text-[13px] font-semibold text-[#37352f] underline underline-offset-2 touch-manipulation"
            >
              {showOthers ? 'Ocultar los otros trabajos' : `Agregar otros trabajos (${others.length})`}
            </button>
          )}
        </div>

        <label className="flex cursor-pointer items-center gap-2.5 text-[13px] text-[#37352f]">
          <input type="checkbox" checked={copyMe} onChange={e => setCopyMe(e.target.checked)} className="h-4 w-4 accent-[#37352f]" />
          Enviarme una copia a {setup.senderEmail}
        </label>

        <p className="text-[12px] text-[#787774]">
          Va toda la información {count === 1 ? 'del trabajo' : 'de cada trabajo'}
          {photoCount > 0 ? ` y ${photoCount === 1 ? 'la captura' : `las ${photoCount} capturas`} del GPS.` : '.'}
        </p>
        {error && <p className="text-[13px] text-red-600">{error}</p>}

        <button
          type="button"
          onClick={() => void send()}
          disabled={sending || count === 0 || !to.trim()}
          className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#37352f] py-3 text-[15px] font-semibold text-white hover:bg-[#2f2d28] disabled:opacity-50 touch-manipulation"
        >
          {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
          {sending ? 'Enviando…' : count === 1 ? 'Enviar trabajo' : `Enviar ${count} trabajos`}
        </button>
      </div>
    )
  }

  return createPortal(
    <dialog open aria-label="Enviar por correo" className="fixed inset-0 z-[10000] m-0 flex h-full max-h-none w-full max-w-none items-end justify-center border-0 bg-transparent p-0 sm:items-center">
      <button type="button" aria-label="Cerrar" className="absolute inset-0 bg-black/50 animate-fade-in-backdrop" onClick={onClose} />
      <div className="relative flex max-h-[92vh] w-full max-w-md flex-col rounded-t-3xl bg-white shadow-2xl animate-slide-up-modal sm:rounded-2xl">
        <div className="flex items-center justify-between gap-3 border-b border-[rgba(55,53,47,0.09)] px-5 py-3.5">
          <div className="flex items-center gap-2 text-[16px] font-bold text-[#37352f]">
            <Mail className="h-4 w-4" /> Enviar por correo
          </div>
          <button type="button" onClick={onClose} aria-label="Cerrar" className="rounded-full p-1.5 text-[#787774] hover:bg-[rgba(55,53,47,0.06)]">
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="overflow-y-auto px-5 pt-4 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
          {body}
        </div>
      </div>
    </dialog>,
    document.body,
  )
}
