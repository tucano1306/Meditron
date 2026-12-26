'use client'

import { ChevronLeft, ChevronRight } from 'lucide-react'
import { FUEL_PERIODS, fuelRange, monthLabel, shiftFuelPeriod, type FuelPeriod } from '@/lib/fuel'
import { formatKeyLong, formatKeyShort } from '@/lib/report-format'
import { relativeDayLabel } from './payment/shared'
import { Segmented } from './fare/shared'

// Ver por día, semana (lunes a domingo) o mes: ir al anterior o al siguiente,
// o tocar las fechas para saltar a otro día. Lo usan Gasolina y Gastos; las
// flechas solas (`PeriodNav`), la gasolina por trabajo, que va por semana.

/** "Hoy", "Esta semana", "diciembre 2026"... y debajo las fechas */
export function periodTitle(period: FuelPeriod, start: string, end: string, today: string): { title: string; detail: string } {
  if (period === 'day') return { title: relativeDayLabel(start, today, formatKeyShort(start)), detail: formatKeyLong(start) }
  if (period === 'week') {
    const current = start <= today && today <= end
    return { title: current ? 'Esta semana' : `Semana del ${formatKeyShort(start)}`, detail: `${formatKeyShort(start)} – ${formatKeyShort(end)}` }
  }
  const month = start.slice(0, 7)
  return { title: monthLabel(month), detail: month === today.slice(0, 7) ? 'Este mes' : '' }
}

interface PeriodNavProps {
  readonly period: FuelPeriod
  /** Un día dentro del periodo que se ve */
  readonly anchor: string
  readonly today: string
  /** Otro día (el periodo sigue igual); nunca después de hoy */
  readonly onDayChange: (day: string) => void
}

/** Las flechas al periodo anterior y al siguiente y, en medio, sus fechas (tocarlas salta a otro día) */
export function PeriodNav({ period, anchor, today, onDayChange }: PeriodNavProps) {
  const range = fuelRange(period, anchor)
  const heading = periodTitle(period, range.start, range.end, today)
  return (
    <div className="flex items-center gap-2">
      <button type="button" onClick={() => onDayChange(shiftFuelPeriod(period, anchor, -1))} aria-label="Anterior" className="rounded-lg p-2 text-ink-2 hover:bg-ink/[0.06] touch-manipulation">
        <ChevronLeft className="h-4 w-4" />
      </button>
      {/* Toca las fechas para ir a otro día */}
      <label className="relative min-w-0 flex-1 cursor-pointer rounded-lg py-0.5 text-center hover:bg-ink/[0.04]">
        <span className="block truncate text-[14px] font-semibold text-ink first-letter:uppercase">{heading.title}</span>
        {heading.detail && <span className="block truncate text-[12px] tabular-nums text-ink-2">{heading.detail}</span>}
        <input
          type="date"
          value={anchor}
          max={today}
          onChange={e => { if (e.target.value) onDayChange(e.target.value > today ? today : e.target.value) }}
          onClick={e => { try { e.currentTarget.showPicker() } catch { /* el navegador abre el suyo */ } }}
          aria-label="Elegir fecha"
          className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
        />
      </label>
      <button type="button" onClick={() => onDayChange(shiftFuelPeriod(period, anchor, 1))} disabled={range.end >= today} aria-label="Siguiente" className="rounded-lg p-2 text-ink-2 hover:bg-ink/[0.06] disabled:opacity-30 touch-manipulation">
        <ChevronRight className="h-4 w-4" />
      </button>
    </div>
  )
}

interface PeriodPickerProps extends PeriodNavProps {
  /** Para lectores de pantalla: "Ver el gasto por" */
  readonly label: string
  readonly onPeriodChange: (period: FuelPeriod) => void
}

export function PeriodPicker({ label, period, anchor, today, onPeriodChange, onDayChange }: PeriodPickerProps) {
  return (
    <>
      <Segmented label={label} value={period} options={FUEL_PERIODS} onChange={onPeriodChange} />
      <PeriodNav period={period} anchor={anchor} today={today} onDayChange={onDayChange} />
    </>
  )
}
