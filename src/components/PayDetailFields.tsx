'use client'

import type { ReactNode } from 'react'
import { PART_TEXT, round2 } from '@/lib/job-pay'
import { formatCurrency } from '@/lib/utils'
import { PayDiffText } from './CompareTable'

// Los campos para anotar el pago de un trabajo por partes, en el mismo orden
// del reporte de la compañía. Al elegir las horas de manejo el monto se pone
// solo (horas × tarifa) y el total se va sumando.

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

interface PayDetailFieldsProps {
  readonly rate: number
  /** Segundos pagados del trabajo */
  readonly seconds: number
  /** Con overtime el monto de las horas lo calcula la app; null: se puede escribir */
  readonly autoBase: number | null
  /** El monto de las horas sale de horas × tarifa (no está puesto a mano) */
  readonly followsRate: boolean
  readonly values: { readonly baseAmount: string; readonly driveHours: string; readonly drivePay: string; readonly gratuity: string }
  readonly total: number
  /** Lo que pagó la compañía; null si no se anota por trabajo */
  readonly paid: string | null
  readonly onBaseChange: (value: string) => void
  readonly onDriveChange: (hours: string, pay: string) => void
  readonly onGratuityChange: (value: string) => void
  readonly onPaidChange: (value: string) => void
}

export function PayDetailFields({ rate, seconds, autoBase, followsRate, values, total, paid, onBaseChange, onDriveChange, onGratuityChange, onPaidChange }: PayDetailFieldsProps) {
  const hours = (seconds / 3600).toFixed(2)
  const setDrive = (text: string) => onDriveChange(text, typed(text) > 0 ? String(round2(typed(text) * rate)) : '')
  const driveHours = typed(values.driveHours)

  return (
    <div className="space-y-3">
      <Row name={PART_TEXT.hours.name} help={`Horas · ${hours}h${followsRate ? ` @ $${rate}` : ''}`}>
        {autoBase === null
          ? <MoneyInput id="edit-calc" value={values.baseAmount} label="Pago de las horas" onChange={onBaseChange} />
          : <span className="text-[15px] font-semibold tabular-nums text-ink">{formatCurrency(autoBase)}</span>}
      </Row>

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
      </div>

      <div className="border-t border-ink/[0.08] pt-3">
        <Row name={PART_TEXT.gratuity.name} help="Propina que te paga la compañía (no la de cash)">
          <MoneyInput id="edit-gratuity" value={values.gratuity} label="Propina que paga la compañía" onChange={onGratuityChange} />
        </Row>
      </div>

      <div className="flex items-center justify-between rounded-lg bg-ink/[0.05] px-3 py-2">
        <span className="text-[12px] font-bold uppercase tracking-wide text-ink">Trip Total</span>
        <span className="text-[17px] font-bold tabular-nums text-ink">{formatCurrency(total)}</span>
      </div>

      {paid !== null && (
        <div className="space-y-1.5" data-guide="entry-save">
          <Row name="Te pagaron" help="El Trip Total de su reporte">
            <MoneyInput id="edit-paid" value={paid} label="Lo que pagó la compañía" onChange={onPaidChange} />
          </Row>
          {typed(paid) > 0 && <div className="text-right text-[12px]"><PayDiffText diff={round2(typed(paid) - total)} /></div>}
        </div>
      )}
    </div>
  )
}
