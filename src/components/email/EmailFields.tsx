'use client'

import { useEffect, useState } from 'react'
import type { JobEmailKind } from '@/lib/job-email'

// Lo que tienen en común los correos de los trabajos (enviarlos a la oficina y
// pedir que revisen un pago): los datos para prepararlo y sus campos.

export interface EmailCandidate {
  id: string
  date: string
  title: string
  detail: string
  photos: number
  emailedAt: string | null
}

export interface EmailSetup {
  configured: boolean
  recipients: string[]
  senderEmail: string
  candidates: EmailCandidate[]
  /** Por Hora: el número que sigue para pedir que revisen un pago y el último enviado */
  ticket: { next: number; last: number | null } | null
}

export const MAX_EMAIL_JOBS = 20
const MAX_MESSAGE = 1000

const input = 'mt-1 w-full rounded-lg border border-ink/[0.16] bg-white px-3 py-2.5 text-ink placeholder:text-ink-4 focus:border-brand focus:outline-none'

/** A quién se le mandan los trabajos de la compañía de `jobId` y si se puede enviar; los correos ya vienen puestos */
export function useEmailSetup(kind: JobEmailKind, jobId: string) {
  const [setup, setSetup] = useState<EmailSetup | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [to, setTo] = useState('')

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

  return { setup, loadError, to, setTo }
}

export function EmailTo({ value, onChange }: { readonly value: string; readonly onChange: (value: string) => void }) {
  return (
    <div>
      <label htmlFor="job-email-to" className="text-[12px] font-semibold text-ink">Para</label>
      <input
        id="job-email-to"
        type="email"
        inputMode="email"
        autoComplete="email"
        multiple
        value={value}
        onChange={e => onChange(e.target.value)}
        placeholder="oficina@compania.com"
        className={input}
        style={{ fontSize: '16px' }}
      />
      <p className="mt-1 text-[11px] text-ink-3">Varios correos separados por coma. Quedan guardados para la próxima vez.</p>
    </div>
  )
}

export function EmailMessage({ value, onChange, placeholder }: { readonly value: string; readonly onChange: (value: string) => void; readonly placeholder: string }) {
  return (
    <div>
      <label htmlFor="job-email-message" className="text-[12px] font-semibold text-ink">
        Mensaje <span className="font-normal text-ink-3">(opcional)</span>
      </label>
      <textarea
        id="job-email-message"
        value={value}
        maxLength={MAX_MESSAGE}
        rows={3}
        onChange={e => onChange(e.target.value)}
        placeholder={placeholder}
        className={`${input} resize-none`}
        style={{ fontSize: '16px' }}
      />
    </div>
  )
}

export function EmailCopyMe({ checked, onChange, email }: { readonly checked: boolean; readonly onChange: (checked: boolean) => void; readonly email: string }) {
  return (
    <label className="flex cursor-pointer items-center gap-2.5 text-[13px] text-ink">
      <input type="checkbox" checked={checked} onChange={e => onChange(e.target.checked)} className="h-4 w-4 accent-brand" />
      Enviarme una copia a {email}
    </label>
  )
}
