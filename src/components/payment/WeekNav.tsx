'use client'

import { useState, type ReactNode } from 'react'
import { ChevronLeft, ChevronRight, Loader2, Undo2 } from 'lucide-react'
import { addDaysToKey, daysBetweenKeys, type DateRange } from '@/lib/date-keys'
import { formatRange } from '@/lib/display'
import { fuelRange } from '@/lib/fuel'

// La semana que se ve en Trabajos y Cobros, de lunes a domingo como todo Por
// Pago (las tarjetas de arriba, Gastos y las cuentas de la semana). Al abrir,
// la que corre; las flechas van a otra y tocar las fechas salta a la semana de
// cualquier día.

/** Lunes a domingo de la semana de ese día */
export function paymentWeek(day: string): DateRange {
  return fuelRange('week', day)
}

/** "Esta semana", "Semana pasada" o "Hace 3 semanas", y debajo sus fechas */
export function weekHeading(start: string, today: string): { title: string; dates: string } {
  const end = addDaysToKey(start, 6)
  const ago = Math.round(daysBetweenKeys(start, paymentWeek(today).start) / 7)
  const title = ago <= 0 ? 'Esta semana' : ago === 1 ? 'Semana pasada' : `Hace ${ago} semanas`
  const year = end.slice(0, 4) === today.slice(0, 4) ? '' : ` ${end.slice(0, 4)}`
  return { title, dates: `${formatRange(start, end)}${year}` }
}

/**
 * La semana que se ve: la que corre (sigue a hoy, también pasada la
 * medianoche del domingo) o la de un día elegido.
 */
export function useShownWeek(today: string) {
  /** Un día de la semana elegida; null: la que corre */
  const [day, setDay] = useState<string | null>(null)
  const week = paymentWeek(day ?? today)
  const show = (next: string) => setDay(paymentWeek(next).end >= today ? null : next)
  return { week, isThisWeek: day === null, show }
}

interface WeekNavProps {
  /** Lunes de la semana que se ve */
  readonly start: string
  readonly today: string
  readonly loading?: boolean
  /** Lo de esa semana, debajo de las fechas */
  readonly children?: ReactNode
  /** Otro día: se ve su semana */
  readonly onChange: (day: string) => void
}

export function WeekNav({ start, today, loading = false, children, onChange }: WeekNavProps) {
  const { title, dates } = weekHeading(start, today)
  const isThisWeek = addDaysToKey(start, 6) >= today
  return (
    <div>
      <div className="flex items-center justify-between gap-2">
        <button type="button" onClick={() => onChange(addDaysToKey(start, -7))} aria-label="Semana anterior" className="rounded-lg p-2 text-ink-2 hover:bg-ink/[0.08] hover:text-ink touch-manipulation">
          <ChevronLeft className="h-5 w-5" />
        </button>
        {/* Toca las fechas para ir a la semana de otro día */}
        <label className="relative min-w-0 flex-1 cursor-pointer rounded-lg py-0.5 text-center hover:bg-ink/[0.04]">
          <span className="flex items-center justify-center gap-2 text-[16px] font-bold text-ink">
            {title}
            {loading && <Loader2 className="h-3.5 w-3.5 animate-spin text-ink-3" />}
          </span>
          <span className="block text-[12px] font-semibold tabular-nums text-ink-2">Lun a dom · {dates}</span>
          <input
            type="date"
            value={start}
            max={today}
            onChange={e => { if (e.target.value) onChange(e.target.value) }}
            onClick={e => { try { e.currentTarget.showPicker() } catch { /* el navegador abre el suyo */ } }}
            aria-label="Ir a la semana de otro día"
            className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
          />
        </label>
        <button type="button" onClick={() => onChange(addDaysToKey(start, 7))} disabled={isThisWeek} aria-label="Semana siguiente" className="rounded-lg p-2 text-ink-2 hover:bg-ink/[0.08] hover:text-ink disabled:opacity-30 touch-manipulation">
          <ChevronRight className="h-5 w-5" />
        </button>
      </div>
      {children && <div className="mt-1 text-center text-[12px] tabular-nums text-ink-2">{children}</div>}
      {!isThisWeek && (
        <div className="mt-2 flex justify-center">
          <button
            type="button"
            onClick={() => onChange(today)}
            className="inline-flex items-center gap-1.5 rounded-full bg-brand/[0.1] px-3 py-1.5 text-[12px] font-semibold text-brand hover:bg-brand/[0.16] touch-manipulation"
          >
            <Undo2 className="h-3.5 w-3.5" /> Volver a esta semana
          </button>
        </div>
      )}
    </div>
  )
}

/** Al final de la lista: la semana de antes (lleva arriba, a sus fechas) */
export function PreviousWeekButton({ start, onShow }: { readonly start: string; readonly onShow: (day: string) => void }) {
  const previous = addDaysToKey(start, -7)
  return (
    <div className="flex justify-center py-1">
      <button
        type="button"
        onClick={() => onShow(previous)}
        className="inline-flex items-center gap-1.5 rounded-xl border border-ink/[0.16] bg-white px-4 py-2.5 text-[13px] font-semibold text-ink shadow-sm hover:bg-ink/[0.04] touch-manipulation"
      >
        <ChevronLeft className="h-4 w-4" /> Ver la semana anterior · {formatRange(previous, addDaysToKey(previous, 6))}
      </button>
    </div>
  )
}
