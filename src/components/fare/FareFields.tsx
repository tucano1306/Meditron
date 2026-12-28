'use client'

import { useState, type ReactNode } from 'react'
import { ChevronDown, Plus, Trash2 } from 'lucide-react'
import { EXTRA_STOPS_LABEL, FARE_LIMITS, fareExtraOf, isBaseCharge, isStopCharge, round2, type FareCharge } from '@/lib/fare-share'
import { PAY_ACCENT } from '../payment/shared'
import { inputClass, labelClass, parseAmount, Segmented } from './shared'

// Campos de la tarifa de un viaje que se usan al subirlo (captura o a mano) y
// al editar el trabajo: las líneas de la tarifa y los datos del viaje.

/** Una línea de la tarifa mientras se escribe */
export interface ChargeDraft { label: string; amount: string }

const FLAT_RATE_LINE: ChargeDraft = { label: 'Flat Rate', amount: '' }

/** Líneas de la tarifa ya escritas (sin las vacías); null si alguna está mal */
export function chargesOf(drafts: readonly ChargeDraft[]): FareCharge[] | null {
  const charges: FareCharge[] = []
  for (const line of drafts) {
    const label = line.label.replaceAll(/\s+/g, ' ').trim()
    if (!label && !line.amount.trim()) continue
    const amount = parseAmount(line.amount)
    if (!label || amount === null || Math.abs(amount) > FARE_LIMITS.amount) return null
    charges.push({ label, amount: round2(amount) })
  }
  return charges
}

/** Las líneas para escribir; sin tarifa se empieza con el Flat Rate */
export function chargeDraftsOf(charges: readonly FareCharge[]): ChargeDraft[] {
  return charges.length > 0 ? charges.map(c => ({ label: c.label, amount: String(c.amount) })) : [{ ...FLAT_RATE_LINE }]
}

/** La tarifa sin tolls, parking ni misceláneos (esos se escriben aparte) */
export function withoutFareExtras(charges: readonly FareCharge[]): FareCharge[] {
  return charges.filter(c => fareExtraOf(c.label) === null)
}

/** Las líneas de la tarifa: nombre y monto de cada una */
export function ChargeLinesInput({ lines, onChange, action, focusLast = null }: {
  readonly lines: ChargeDraft[]
  readonly onChange: (lines: ChargeDraft[]) => void
  /** Botón a la derecha de "Agregar línea" */
  readonly action?: ReactNode
  /** Al abrirse: el cursor en el monto de la última línea (la de Extra Stops que se acaba de agregar) */
  readonly focusLast?: 'amount' | null
}) {
  // La línea recién agregada recibe el cursor (la de Extra Stops, en su monto)
  const [added, setAdded] = useState<'label' | 'amount' | null>(focusLast)
  const valid = chargesOf(lines) !== null
  const update = (i: number, patch: Partial<ChargeDraft>) => onChange(lines.map((line, j) => (j === i ? { ...line, ...patch } : line)))
  const room = lines.length < FARE_LIMITS.lines
  // Solo algunos viajes tienen Extra Stops: se agregan con un toque
  const canAddStops = room && !lines.some(line => isStopCharge(line.label))

  return (
    <div className="space-y-2 rounded-xl border border-ink/[0.16] p-3">
      {lines.map((line, i) => (
        <div key={i} className="flex items-center gap-2">
          <input
            value={line.label}
            maxLength={FARE_LIMITS.label}
            onChange={e => update(i, { label: e.target.value })}
            placeholder="Ej: Flat Rate"
            aria-label="Línea de la tarifa"
            autoFocus={added === 'label' && i === lines.length - 1}
            className="min-w-0 flex-1 rounded-lg border border-ink/[0.16] px-2.5 py-2 text-ink focus:border-brand focus:outline-none"
            style={{ fontSize: '16px' }}
          />
          <span className="relative w-28 flex-shrink-0">
            <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[13px] text-ink-3">$</span>
            <input
              type="number"
              inputMode="decimal"
              step="0.01"
              value={line.amount}
              onChange={e => update(i, { amount: e.target.value })}
              placeholder="0.00"
              aria-label={`Monto de ${line.label || 'la línea'}`}
              autoFocus={added === 'amount' && i === lines.length - 1}
              // El Flat Rate: recibe el cursor al tocar el pago del trabajo
              data-base={isBaseCharge(line.label) ? '' : undefined}
              className="w-full rounded-lg border border-ink/[0.16] py-2 pl-6 pr-2.5 text-right tabular-nums text-ink focus:border-brand focus:outline-none"
              style={{ fontSize: '16px' }}
            />
          </span>
          <button type="button" onClick={() => onChange(lines.filter((_, j) => j !== i))} aria-label={`Quitar ${line.label || 'línea'}`} className="flex-shrink-0 rounded-lg p-2 text-ink-3 hover:bg-red-50 hover:text-red-600">
            <Trash2 className="h-4 w-4" />
          </button>
        </div>
      ))}
      <div className="flex items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1">
          {room && (
            <button type="button" onClick={() => { setAdded('label'); onChange([...lines, { label: '', amount: '' }]) }} className="flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-[13px] font-semibold hover:bg-brand/[0.06]" style={{ color: PAY_ACCENT }}>
              <Plus className="h-4 w-4" /> Agregar línea
            </button>
          )}
          {canAddStops && (
            <button type="button" onClick={() => { setAdded('amount'); onChange([...lines, { label: EXTRA_STOPS_LABEL, amount: '' }]) }} className="flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-[13px] font-semibold hover:bg-brand/[0.06]" style={{ color: PAY_ACCENT }}>
              <Plus className="h-4 w-4" /> Extra Stops
            </button>
          )}
        </div>
        {action}
      </div>
      {!valid && <p className="text-[12px] text-red-600">Cada línea necesita un nombre y un monto.</p>}
    </div>
  )
}

// ── Datos del viaje ───────────────────────────────────────────────────────────

export type TripDetailKey = 'pickup' | 'dropoff' | 'passenger' | 'account' | 'requirements' | 'billing' | 'serviceType' | 'vehicle'

export type TripDetailValues = Partial<Record<TripDetailKey, string>> & { readonly collect: boolean | null }

const TRIP_DETAIL_FIELDS: { key: TripDetailKey; label: string; max: number; long?: boolean }[] = [
  { key: 'pickup', label: 'Recogida', max: 200 },
  { key: 'dropoff', label: 'Destino', max: 200 },
  { key: 'passenger', label: 'Pasajero', max: 80 },
  { key: 'account', label: 'Cuenta (cliente)', max: 80 },
  { key: 'requirements', label: 'Indicaciones', max: FARE_LIMITS.text, long: true },
  { key: 'billing', label: 'Cómo paga el cliente', max: 60 },
  { key: 'serviceType', label: 'Servicio', max: 80 },
  { key: 'vehicle', label: 'Vehículo', max: 30 },
]

/** Recogida, destino, pasajero… (plegado: son opcionales). `hide`: los que se escriben en otro lado */
export function TripDetailsFields({ value, onChange, hide = [] }: {
  readonly value: TripDetailValues
  readonly onChange: (patch: Partial<Record<TripDetailKey, string>> & { collect?: boolean | null }) => void
  readonly hide?: readonly TripDetailKey[]
}) {
  const [open, setOpen] = useState(false)
  const fields = TRIP_DETAIL_FIELDS.filter(f => !hide.includes(f.key))
  const filled = fields.filter(f => value[f.key]?.trim()).length
  const hint = `Opcional · ${fields.slice(0, 3).map(f => f.label.toLowerCase()).join(', ')}…`
  return (
    <section className="rounded-xl border border-ink/[0.09]">
      <button type="button" onClick={() => setOpen(o => !o)} aria-expanded={open} className="flex w-full items-center gap-2 px-3 py-2.5 text-left touch-manipulation">
        <span className="min-w-0 flex-1">
          <span className="block text-[13px] font-semibold text-ink">Datos del viaje</span>
          <span className="block truncate text-[12px] text-ink-2">
            {value.pickup && value.dropoff ? `${value.pickup} → ${value.dropoff}` : filled > 0 ? `${filled} datos` : hint}
          </span>
        </span>
        <ChevronDown className={`h-4 w-4 flex-shrink-0 text-ink-3 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <div className="space-y-3 border-t border-ink/[0.09] px-3 py-3 animate-fade-in">
          {fields.map(field => (
            <label key={field.key} className={labelClass}>
              {field.label}
              {field.long ? (
                <textarea value={value[field.key] ?? ''} maxLength={field.max} rows={2} onChange={e => onChange({ [field.key]: e.target.value })} className={`${inputClass} resize-none`} style={{ fontSize: '16px' }} />
              ) : (
                <input value={value[field.key] ?? ''} maxLength={field.max} onChange={e => onChange({ [field.key]: e.target.value })} className={inputClass} style={{ fontSize: '16px' }} />
              )}
            </label>
          ))}
          <div>
            <div className={labelClass}>¿Le cobras al cliente?</div>
            <div className="mt-1">
              <Segmented
                label="Le cobras al cliente"
                value={value.collect === null ? 'unknown' : value.collect ? 'yes' : 'no'}
                options={[{ value: 'no', label: 'No' }, { value: 'yes', label: 'Sí' }, { value: 'unknown', label: 'No sé' }]}
                onChange={choice => onChange({ collect: choice === 'unknown' ? null : choice === 'yes' })}
              />
            </div>
          </div>
        </div>
      )}
    </section>
  )
}
