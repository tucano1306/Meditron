'use client'

import { CalendarDays } from 'lucide-react'
import { addDaysToKey, weekContaining } from '@/lib/date-keys'
import { formatRange } from '@/lib/display'
import { formatKeyShort } from '@/lib/report-format'
import {
  PAY_FREQUENCIES, capitalize, frequencyAt, nextPayPeriod, payPeriodOf, scheduledPeriod, withSchedule,
  type PayFrequency, type ScheduleOwner,
} from '@/lib/pay-schedule'

// Frecuencia de pago de una compañía (semanal, quincenal o mensual) y el primer
// día de un periodo, con el calendario del teléfono. Lo usan las compañías por
// hora y las de "Por pago" (estas pueden no tener fecha fija).

export interface ScheduleDraft {
  /** null = sin fecha fija (solo "Por pago") */
  frequency: PayFrequency | null
  /** Primer día de un periodo (YYYY-MM-DD) */
  from: string
}

/** Primer día que se propone al elegir una frecuencia: el lunes de esta semana o el 1 del mes */
function suggestedFrom(frequency: PayFrequency, today: string): string {
  return frequency === 'monthly' ? `${today.slice(0, 7)}-01` : weekContaining(today, 1).start
}

/** Lo que tiene hoy la compañía: su frecuencia y el inicio del periodo actual */
export function scheduleDraftOf(owner: ScheduleOwner, today: string): ScheduleDraft {
  const frequency = frequencyAt(owner.paySchedules, today)
  if (frequency) return { frequency, from: scheduledPeriod(owner.paySchedules, today)?.start ?? today }
  if (owner.weekStartsOn !== undefined) return { frequency: 'weekly', from: payPeriodOf(owner, today).start }
  return { frequency: null, from: suggestedFrom('weekly', today) }
}

export function sameScheduleDraft(a: ScheduleDraft, b: ScheduleDraft): boolean {
  return a.frequency === b.frequency && (a.frequency === null || a.from === b.from)
}

/** Para la API: `{ frequency, from }` o null (sin fecha fija) */
export function scheduleBody(draft: ScheduleDraft): { frequency: PayFrequency; from: string } | null {
  return draft.frequency ? { frequency: draft.frequency, from: draft.from } : null
}

const chipClass = (active: boolean) =>
  `rounded-full px-3 py-1.5 text-[13px] font-semibold transition-colors touch-manipulation ${active ? 'bg-[#37352f] text-white' : 'bg-[rgba(55,53,47,0.06)] text-[#37352f] hover:bg-[rgba(55,53,47,0.12)]'}`

interface PayScheduleFieldProps {
  readonly value: ScheduleDraft
  readonly onChange: (value: ScheduleDraft) => void
  /** La compañía como está guardada (para mostrar cómo quedan los periodos) */
  readonly owner: ScheduleOwner
  readonly today: string
  /** Ofrece "Sin fecha fija" (compañías de "Por pago") */
  readonly allowNone?: boolean
  readonly inputClass: string
}

export function PayScheduleField({ value, onChange, owner, today, allowNone = false, inputClass }: PayScheduleFieldProps) {
  const pick = (frequency: PayFrequency | null) => {
    if (frequency === value.frequency) return
    onChange({ frequency, from: value.frequency || !frequency ? value.from : suggestedFrom(frequency, today) })
  }

  // Cómo quedan los periodos con lo elegido (sin guardar todavía)
  let preview: string | null = null
  if (value.frequency && value.from) {
    const draft = { ...owner, paySchedules: withSchedule(owner.paySchedules, owner.weekStartsOn, { from: value.from, frequency: value.frequency }) }
    const day = value.from > today ? value.from : today
    const current = payPeriodOf(draft, day)
    const next = nextPayPeriod(draft, current)
    preview = value.from > today
      ? `Empieza el ${formatKeyShort(value.from)}: ${formatRange(current.start, current.end)}, luego ${formatRange(next.start, next.end)}`
      : `Periodo actual: ${formatRange(current.start, current.end)} · el siguiente: ${formatRange(next.start, next.end)}`
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Cada cuánto te pagan">
        {allowNone && (
          <button type="button" role="radio" aria-checked={value.frequency === null} onClick={() => pick(null)} className={chipClass(value.frequency === null)}>
            Sin fecha fija
          </button>
        )}
        {PAY_FREQUENCIES.map(option => (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={value.frequency === option.value}
            onClick={() => pick(option.value)}
            className={chipClass(value.frequency === option.value)}
          >
            {option.label}
          </button>
        ))}
      </div>
      {value.frequency ? (
        <>
          <label className="block text-[11px] text-[#787774]">
            Primer día del periodo
            <input
              type="date"
              value={value.from}
              max={addDaysToKey(today, 366)}
              onChange={e => e.target.value && onChange({ ...value, from: e.target.value })}
              className={inputClass}
              style={{ fontSize: '16px' }}
            />
          </label>
          {preview && (
            <p className="flex items-start gap-1.5 text-[11px] leading-relaxed text-[#787774]">
              <CalendarDays className="mt-px h-3.5 w-3.5 flex-shrink-0" />
              <span>{preview}. {capitalize(PAY_FREQUENCIES.find(f => f.value === value.frequency)?.help ?? '')} desde esa fecha; lo de antes no cambia.</span>
            </p>
          )}
        </>
      ) : (
        <p className="text-[11px] text-[#787774]">Lo que queda por cobrar se cuenta como deuda desde el día del trabajo.</p>
      )}
    </div>
  )
}
