'use client'

import type { ReactNode } from 'react'
import { Banknote, ChevronRight } from 'lucide-react'

/** Ámbar: falta cobrarlo · verde: ya está revisado */
const TONES = {
  amber: { box: 'border-amber-200 bg-amber-50/70 hover:bg-amber-50', icon: 'bg-amber-100 text-amber-800', title: 'text-amber-900', detail: 'text-amber-800' },
  green: { box: 'border-emerald-200 bg-emerald-50/70 hover:bg-emerald-50', icon: 'bg-emerald-100 text-emerald-800', title: 'text-emerald-900', detail: 'text-emerald-800' },
}

interface MoneyBannerProps {
  readonly tone: keyof typeof TONES
  /** Color de la compañía: la franja de la izquierda */
  readonly color: string
  readonly icon: ReactNode
  readonly title: ReactNode
  /** Se une con " · " */
  readonly details: readonly string[]
  /** Algo que pide atención, debajo */
  readonly warning?: string
  readonly action: string
  readonly onClick: () => void
}

/** Aviso con un monto de una compañía: se toca para ver de dónde sale */
export function MoneyBanner({ tone, color, icon, title, details, warning, action, onClick }: MoneyBannerProps) {
  const style = TONES[tone]
  return (
    <button
      type="button"
      onClick={onClick}
      className={`relative flex w-full items-center gap-3 overflow-hidden rounded-xl border px-4 py-3 text-left shadow-sm transition-colors animate-card-in touch-manipulation ${style.box}`}
    >
      <span aria-hidden className="absolute inset-y-0 left-0 w-1.5" style={{ backgroundColor: color }} />
      <span className={`flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-lg ${style.icon}`}>{icon}</span>
      <span className="min-w-0 flex-1">
        <span className={`block break-words text-[15px] font-bold ${style.title}`}>{title}</span>
        {details.length > 0 && <span className={`block text-[12px] ${style.detail}`}>{details.join(' · ')}</span>}
        {warning && <span className="mt-0.5 block text-[12px] font-semibold text-red-700">{warning}</span>}
      </span>
      <span className={`flex flex-shrink-0 items-center gap-0.5 text-[13px] font-semibold ${style.title}`}>
        {action}
        <ChevronRight className="h-4 w-4" />
      </span>
    </button>
  )
}

interface OwedBannerProps {
  /** Color de la compañía: la franja de la izquierda */
  readonly color: string
  readonly name: string
  /** Monto ya formateado */
  readonly amount: string
  /** Qué falta cobrar (se une con " · ") */
  readonly details: readonly string[]
  readonly onReview: () => void
}

/** Aviso "X te debe $Y" de una compañía. Lo usan Por Hora y Por Pago. */
export function OwedBanner({ color, name, amount, details, onReview }: OwedBannerProps) {
  return (
    <MoneyBanner
      tone="amber"
      color={color}
      icon={<Banknote className="h-5 w-5" />}
      title={<>{name} te debe <span className="tabular-nums">{amount}</span></>}
      details={details}
      action="Revisar"
      onClick={onReview}
    />
  )
}

/** "1 día" / "3 días": el número con la palabra en singular o plural */
export function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`
}
