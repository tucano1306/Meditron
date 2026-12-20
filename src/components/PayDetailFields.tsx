'use client'

import { formatHoursHM, formatWorked } from '@/lib/display'
import type { ReactNode } from 'react'
import { BadgeCheck, CircleAlert, ShieldCheck } from 'lucide-react'
import { PART_TEXT, paidByPart, round2, SAME_MONEY, type PaidPart, type PayPart } from '@/lib/job-pay'
import { formatCurrency } from '@/lib/utils'
import { PayDiffText } from './CompareTable'

// Los campos para anotar el pago de un trabajo por partes, en el mismo orden
// del reporte de la compañía. Al elegir las horas de manejo el monto se pone
// solo (horas × tarifa) y el total se va sumando. Si el trabajo dura menos que
// las horas garantizadas, se ve lo que pone la compañía para llegar a ellas.
// Abierto desde el reporte, cada parte dice lo que paga la hoja.

const DRIVE_HOURS = [1, 2, 3, 4]

const inputClass = 'w-full rounded-lg border border-ink/[0.16] bg-white py-2 text-right font-semibold tabular-nums text-ink focus:border-brand focus:outline-none'

const typed = (value: string) => {
  const n = Number.parseFloat(value.replace(',', '.'))
  return Number.isFinite(n) ? n : 0
}

function MoneyInput({ id, value, label, onChange }: { readonly id: string; readonly value: string; readonly label: string; readonly onChange: (value: string) => void }) {
  return (
    <span className="relative block w-28 flex-shrink-0">
      <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[13px] text-ink-3">$</span>
      <input
        id={id} type="number" inputMode="decimal" step="0.01" min="0" placeholder="0.00"
        value={value} aria-label={label} onChange={e => onChange(e.target.value)}
        className={`${inputClass} pl-6 pr-2.5`} style={{ fontSize: '16px' }}
      />
    </span>
  )
}

function Row({ name, help, children }: { readonly name: string; readonly help: string; readonly children: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="min-w-0">
        <span className="block text-[13px] font-semibold leading-tight text-ink">{name}</span>
        <span className="block text-[11px] leading-tight text-ink-2">{help}</span>
      </span>
      {children}
    </div>
  )
}

/** Lo que dice la hoja del reporte de este trabajo */
export interface SheetValues {
  readonly parts: readonly PaidPart[]
  /** Sus líneas suman el Trip Total: se sabe qué pagó de cada cosa */
  readonly complete: boolean
  readonly total: number
}

/** Debajo de cada parte: lo que paga la hoja, si es lo mismo que tienes o no */
function SheetNote({ sheet, part, mine }: { readonly sheet: SheetValues | null; readonly part: PayPart; readonly mine: number }) {
  if (!sheet?.complete) return null
  const paid = paidByPart(sheet.parts)[part]?.amount ?? 0
  if (paid === 0 && mine === 0) return null
  const equal = Math.abs(paid - mine) < SAME_MONEY
  return (
    <p className={`mt-1 flex items-center justify-end gap-1 text-[12px] font-semibold ${equal ? 'text-emerald-700' : 'text-amber-800'}`}>
      {equal ? <BadgeCheck className="h-3.5 w-3.5" /> : <CircleAlert className="h-3.5 w-3.5" />}
      {paid === 0 ? 'En el reporte no está' : `En el reporte: ${formatCurrency(paid)}`}
    </p>
  )
}

interface PayDetailFieldsProps {
  readonly rate: number
  /** Segundos pagados del trabajo */
  readonly seconds: number
  /** Con overtime el monto de las horas lo calcula la app; null: se puede escribir */
  readonly autoBase: number | null
  /** El monto de las horas sale de horas × tarifa (no está puesto a mano) */
  readonly followsRate: boolean
  readonly values: { readonly baseAmount: string; readonly driveHours: string; readonly drivePay: string; readonly gratuity: string }
  /** Las horas que garantiza la compañía y lo que suma para llegar a ellas (null: no hace falta) */
  readonly guarantee: { readonly minHours: number; readonly amount: number } | null
  readonly total: number
  /** Lo que pagó la compañía; null si no se anota por trabajo */
  readonly paid: string | null
  /** Abierto desde la revisión del reporte */
  readonly sheet: SheetValues | null
  /** Debajo de la propina: la pregunta de si es la misma que la de cash */
  readonly tipQuestion?: ReactNode
  /** Esa pregunta está sin contestar */
  readonly tipPending?: boolean
  readonly onBaseChange: (value: string) => void
  readonly onDriveChange: (hours: string, pay: string) => void
  readonly onGratuityChange: (value: string) => void
  readonly onPaidChange: (value: string) => void
}

/** Lo que paga la hoja, para verlo: se anota al guardar la revisión */
function SheetTotal({ sheet, total, before, tipPending }: { readonly sheet: SheetValues; readonly total: number; readonly before: number; readonly tipPending: boolean }) {
  return (
    <div className="space-y-1" data-guide="entry-save">
      <Row name="Te pagaron" help="El Trip Total del reporte; se anota al guardar la revisión">
        <span className="flex-shrink-0 text-[17px] font-bold tabular-nums text-ink">{formatCurrency(sheet.total)}</span>
      </Row>
      {sheet.complete
        ? <div className="text-right text-[12px]"><PayDiffText diff={round2(sheet.total - total)} tipPending={tipPending} /></div>
        : <p className="text-[12px] font-semibold text-amber-800">Falta leer una línea de la hoja. Corrígela en la revisión antes de comparar.</p>}
      {before > 0 && Math.abs(before - sheet.total) >= SAME_MONEY && <p className="text-[12px] text-ink-2">Antes tenías anotado {formatCurrency(before)}.</p>}
    </div>
  )
}

export function PayDetailFields({ rate, seconds, autoBase, followsRate, values, guarantee, total, paid, sheet, tipQuestion, tipPending = false, onBaseChange, onDriveChange, onGratuityChange, onPaidChange }: PayDetailFieldsProps) {
  const worked = formatWorked(seconds)
  const setDrive = (text: string) => onDriveChange(text, typed(text) > 0 ? String(round2(typed(text) * rate)) : '')
  const driveHours = typed(values.driveHours)
  const base = autoBase ?? typed(values.baseAmount)
  const hoursPay = round2(base + (guarantee?.amount ?? 0))
  const others = sheet?.complete ? sheet.parts.filter(({ part }) => part === 'overtime' || part === 'other') : []

  return (
    <div className="space-y-3">
      <div className="space-y-2">
        <Row name={PART_TEXT.hours.name} help={`Horas · ${worked}${followsRate ? ` @ $${rate}` : ''}`}>
          {autoBase === null
            ? <MoneyInput id="edit-calc" value={values.baseAmount} label="Pago de las horas" onChange={onBaseChange} />
            : <span className="text-[15px] font-semibold tabular-nums text-ink">{formatCurrency(autoBase)}</span>}
        </Row>
        {guarantee && (
          <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-emerald-900">
            <div className="flex items-center justify-between gap-3">
              <span className="flex min-w-0 items-center gap-1.5 text-[13px] font-semibold"><ShieldCheck className="h-4 w-4 flex-shrink-0" />Garantía de {guarantee.minHours} horas</span>
              <span className="flex-shrink-0 text-[16px] font-bold tabular-nums">+{formatCurrency(guarantee.amount)}</span>
            </div>
            <p className="mt-0.5 text-[12px] leading-snug">Trabajaste {worked} y te pagan {formatHoursHM(guarantee.minHours)}: {formatCurrency(base)} + {formatCurrency(guarantee.amount)} = <b>{formatCurrency(hoursPay)}</b></p>
          </div>
        )}
        <SheetNote sheet={sheet} part="hours" mine={hoursPay} />
      </div>

      <div className="space-y-2 border-t border-ink/[0.08] pt-3">
        <Row name={PART_TEXT.drive.name} help={`Horas de manejo que te pagan × $${rate}`}>
          <MoneyInput id="edit-drive-pay" value={values.drivePay} label="Pago del driving time" onChange={pay => onDriveChange(values.driveHours, pay)} />
        </Row>
        <div className="flex items-center gap-1.5">
          {DRIVE_HOURS.map(option => (
            <button
              key={option}
              type="button"
              aria-pressed={driveHours === option}
              onClick={() => setDrive(driveHours === option ? '' : String(option))}
              className={`flex-1 rounded-full py-2 text-[13px] font-semibold transition-colors touch-manipulation ${driveHours === option ? 'bg-brand text-white' : 'bg-ink/[0.06] text-ink hover:bg-ink/[0.12]'}`}
            >
              {option} h
            </button>
          ))}
          <span className="relative block w-24 flex-shrink-0">
            <input
              id="edit-drive-hours" type="number" inputMode="decimal" step="0.25" min="0" max="48" placeholder="Otras"
              value={values.driveHours} aria-label="Horas de driving time" onChange={e => setDrive(e.target.value)}
              className={`${inputClass} pl-2 pr-6`} style={{ fontSize: '16px' }}
            />
            <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-[13px] text-ink-3">h</span>
          </span>
        </div>
        <SheetNote sheet={sheet} part="drive" mine={typed(values.drivePay)} />
      </div>

      <div className="space-y-2 border-t border-ink/[0.08] pt-3">
        <Row name={PART_TEXT.gratuity.name} help="Propina que te paga la compañía (no la de cash)">
          <MoneyInput id="edit-gratuity" value={values.gratuity} label="Propina que paga la compañía" onChange={onGratuityChange} />
        </Row>
        <SheetNote sheet={sheet} part="gratuity" mine={typed(values.gratuity)} />
        {tipQuestion}
      </div>

      {others.map(({ part, label, amount }) => (
        <div key={`${part}-${label}`} className="flex items-center justify-between gap-3 border-t border-ink/[0.08] pt-3 text-[13px] text-ink">
          <span className="min-w-0 truncate">{PART_TEXT[part].name} en el reporte · {label}</span>
          <span className="flex-shrink-0 font-semibold tabular-nums">{formatCurrency(amount)}</span>
        </div>
      ))}

      <div className="flex items-center justify-between rounded-lg bg-ink/[0.05] px-3 py-2">
        <span className="text-[12px] font-bold uppercase tracking-wide text-ink">Trip Total</span>
        <span className="text-[17px] font-bold tabular-nums text-ink">{formatCurrency(total)}</span>
      </div>

      {sheet && <SheetTotal sheet={sheet} total={total} before={typed(paid ?? '')} tipPending={tipPending} />}
      {!sheet && paid !== null && (
        <div className="space-y-1.5" data-guide="entry-save">
          <Row name="Te pagaron" help="El Trip Total de su reporte">
            <MoneyInput id="edit-paid" value={paid} label="Lo que pagó la compañía" onChange={onPaidChange} />
          </Row>
          {typed(paid) > 0 && <div className="text-right text-[12px]"><PayDiffText diff={round2(typed(paid) - total)} tipPending={tipPending} /></div>}
        </div>
      )}
    </div>
  )
}
