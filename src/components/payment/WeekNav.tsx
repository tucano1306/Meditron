'use client'

import { useState, type ReactNode } from 'react'
import { CalendarDays, ChevronLeft, ChevronRight, Loader2, Undo2, type LucideIcon } from 'lucide-react'
import { addDaysToKey, daysBetweenKeys, type DateRange } from '@/lib/date-keys'
import { formatRange } from '@/lib/display'
import { fuelRange } from '@/lib/fuel'
import { formatCurrency } from '@/lib/utils'

// La semana que se ve en Trabajos y Cobros, de lunes a domingo como todo Por
// Pago (las tarjetas de arriba, Gastos y las cuentas de la semana). Al abrir,
// la que corre; las flechas van a otra y tocar las fechas salta a la semana de
// cualquier día. Va en una tarjeta morada que llama la atención, con lo de esa
// semana en grande y lo demás en pastillas.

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

/** La tarjeta morada (la semana, o lo que se busca en Trabajos) */
export function WeekHero({ children }: { readonly children: ReactNode }) {
  return <section className="week-hero relative overflow-hidden rounded-3xl px-3 pb-4 pt-3 sm:px-4">{children}</section>
}

/** La cifra grande y, debajo, qué es y lo demás en pastillas (`HeroChip`) */
export function HeroFigure({ amount, children }: { readonly amount: number; readonly children?: ReactNode }) {
  return (
    <div className="week-hero-in mt-2 text-center">
      <div className="week-hero-amount text-[42px] font-extrabold leading-none tracking-tight tabular-nums sm:text-[48px]">{formatCurrency(amount)}</div>
      {children && <div className="mt-3 flex flex-wrap items-center justify-center gap-1.5">{children}</div>}
    </div>
  )
}

const CHIP_TONES = {
  glass: 'bg-white/[0.16] text-white ring-1 ring-inset ring-white/30',
  amber: 'week-hero-chip-amber bg-amber-300 text-amber-950',
  emerald: 'week-hero-chip-emerald bg-emerald-300 text-emerald-950',
} as const

/** Una pastilla de la tarjeta morada: la de color dice qué es la cifra */
export function HeroChip({ icon: Icon, tone = 'glass', children }: {
  readonly icon?: LucideIcon
  readonly tone?: keyof typeof CHIP_TONES
  readonly children: ReactNode
}) {
  return (
    <span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-3 py-1 text-[13px] font-bold tabular-nums ${CHIP_TONES[tone]}`}>
      {Icon && <Icon className="h-3.5 w-3.5 flex-shrink-0" aria-hidden />}
      {children}
    </span>
  )
}

const ARROW = 'flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-full bg-white/[0.16] text-white ring-1 ring-inset ring-white/30 transition-colors hover:bg-white/25 disabled:opacity-30 disabled:hover:bg-white/[0.16] touch-manipulation'

interface WeekNavProps {
  /** Lunes de la semana que se ve */
  readonly start: string
  readonly today: string
  readonly loading?: boolean
  /** Lo de esa semana, debajo de las fechas (`HeroFigure`) */
  readonly children?: ReactNode
  /** Otro día: se ve su semana */
  readonly onChange: (day: string) => void
}

export function WeekNav({ start, today, loading = false, children, onChange }: WeekNavProps) {
  const { title, dates } = weekHeading(start, today)
  const isThisWeek = addDaysToKey(start, 6) >= today
  return (
    <WeekHero>
      <div className="flex items-center justify-between gap-2">
        <button type="button" onClick={() => onChange(addDaysToKey(start, -7))} aria-label="Semana anterior" className={ARROW}>
          <ChevronLeft className="h-5 w-5" />
        </button>
        {/* Toca las fechas para ir a la semana de otro día */}
        <label className="relative min-w-0 flex-1 cursor-pointer rounded-xl py-1 text-center transition-colors hover:bg-white/[0.08]">
          <span className="flex items-center justify-center gap-2 text-[18px] font-extrabold leading-tight tracking-tight">
            {title}
            {loading && <Loader2 className="h-4 w-4 animate-spin text-white/80" />}
          </span>
          <span className="mt-0.5 inline-flex items-center gap-1.5 text-[13px] font-semibold tabular-nums text-white/85">
            <CalendarDays className="h-3.5 w-3.5 flex-shrink-0" aria-hidden />
            Lun a dom · {dates}
          </span>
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
        <button type="button" onClick={() => onChange(addDaysToKey(start, 7))} disabled={isThisWeek} aria-label="Semana siguiente" className={ARROW}>
          <ChevronRight className="h-5 w-5" />
        </button>
      </div>
      {children}
      {!isThisWeek && (
        <div className="mt-3 flex justify-center">
          <button
            type="button"
            onClick={() => onChange(today)}
            className="inline-flex items-center gap-1.5 rounded-full bg-white px-3.5 py-1.5 text-[12px] font-bold text-brand shadow-sm transition-colors hover:bg-brand-soft touch-manipulation"
          >
            <Undo2 className="h-3.5 w-3.5" /> Volver a esta semana
          </button>
        </div>
      )}
    </WeekHero>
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
