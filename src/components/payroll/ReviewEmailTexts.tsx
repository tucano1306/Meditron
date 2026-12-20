'use client'

import { REVIEW_TEXT_KEYS, REVIEW_TEXT_LIMITS, type ReviewTexts } from '@/lib/reviewed-pay'
import { inputClass, labelClass } from '../fare/shared'

// Modificar lo que dice el correo de revisión: el asunto, el mensaje y la
// despedida. La cuenta, los datos del trabajo y las fotos salen de los trabajos
// guardados y no se escriben a mano.

interface ReviewEmailTextsProps {
  readonly value: ReviewTexts
  /** Lo que propone la app */
  readonly defaults: ReviewTexts
  readonly disabled: boolean
  readonly onChange: (value: ReviewTexts) => void
}

const FIELDS: Record<keyof ReviewTexts, { label: string; rows: number }> = {
  subject: { label: 'Asunto', rows: 2 },
  opening: { label: 'Mensaje', rows: 11 },
  closing: { label: 'Agradecimiento y despedida', rows: 7 },
}

export function ReviewEmailTexts({ value, defaults, disabled, onChange }: ReviewEmailTextsProps) {
  const changed = REVIEW_TEXT_KEYS.some(key => value[key].trim() !== defaults[key])
  return (
    <div className="space-y-4">
      <p className="text-[13px] leading-relaxed text-ink-2">Escribe en español o en inglés: la app lo pasa al inglés. Tu nombre y tu correo van al final.</p>
      {REVIEW_TEXT_KEYS.map(key => (
        <div key={key}>
          <label htmlFor={`review-${key}`} className={labelClass}>{FIELDS[key].label}</label>
          <textarea
            id={`review-${key}`}
            value={value[key]}
            rows={FIELDS[key].rows}
            maxLength={REVIEW_TEXT_LIMITS[key]}
            disabled={disabled}
            onChange={event => onChange({ ...value, [key]: event.target.value })}
            className={`${inputClass} resize-none leading-relaxed`}
            style={{ fontSize: '16px' }}
          />
        </div>
      ))}
      <p className="text-[12px] leading-relaxed text-ink-2">La cuenta, los datos del trabajo y las fotos los pone la app. Si alguno está mal, corrígelo en el trabajo.</p>
      {changed && (
        <button type="button" onClick={() => onChange(defaults)} disabled={disabled} className="rounded-lg bg-ink/[0.05] px-3.5 py-2.5 text-[13px] font-semibold text-ink hover:bg-ink/[0.09] disabled:opacity-50 touch-manipulation">
          Volver al texto de la app
        </button>
      )}
    </div>
  )
}
