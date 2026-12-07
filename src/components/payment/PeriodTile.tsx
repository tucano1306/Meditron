'use client'

import { PAY_ACCENT } from './shared'

// Cuadro de Hoy, Semana o Mes arriba de Gastos y Propinas: la cifra y debajo
// cuántos trabajos. Tocarlo muestra ese periodo; el que se ve queda marcado.

interface PeriodTileProps {
  readonly label: string
  /** La cifra ya escrita ("$12.00"); "—" mientras carga */
  readonly value: string
  readonly detail: string
  readonly active: boolean
  readonly onClick: () => void
}

export function PeriodTile({ label, value, detail, active, onClick }: PeriodTileProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`rounded-xl px-3 py-2.5 text-left transition-colors touch-manipulation ${active ? 'text-white' : 'border border-[rgba(55,53,47,0.09)] bg-white hover:bg-[rgba(55,53,47,0.03)]'}`}
      style={active ? { backgroundColor: PAY_ACCENT } : undefined}
    >
      <div className={`text-[10px] font-semibold uppercase tracking-wide ${active ? 'text-white/80' : 'text-[#9b9a97]'}`}>{label}</div>
      <div className={`mt-0.5 text-[17px] font-bold tabular-nums ${active ? '' : 'text-[#37352f]'}`}>{value}</div>
      <div className={`truncate text-[11px] tabular-nums ${active ? 'text-white/80' : 'text-[#787774]'}`}>{detail}</div>
    </button>
  )
}

export const jobsLabel = (count: number) => (count === 1 ? '1 trabajo' : `${count} trabajos`)
