'use client'

import type { ReactNode } from 'react'
import { Banknote, CreditCard, FileCheck, Landmark, Lock, Smartphone, Wallet, Zap } from 'lucide-react'
import { isEndPending, type PaymentJob, type PaymentMethod } from '@/lib/payment-jobs'
import { formatTime12 } from '@/lib/report-format'

// Piezas visuales compartidas del modo "Por pago".

/** Color de identidad del modo por pago */
export const PAY_ACCENT = '#5b3df5'

/** "8:10 AM → 10:50 AM"; si el trabajo sigue (sin salida todavía), "8:10 AM → en curso" */
export function jobHoursLabel(job: Pick<PaymentJob, 'startTime' | 'endTime' | 'endPending' | 'closedAt'>): string {
  return `${formatTime12(job.startTime)} → ${isEndPending(job) ? 'en curso' : formatTime12(job.endTime)}`
}

export const METHOD_ICONS: Record<PaymentMethod, ReactNode> = {
  cash: <Banknote className="h-3.5 w-3.5" />,
  zelle: <Zap className="h-3.5 w-3.5" />,
  card: <CreditCard className="h-3.5 w-3.5" />,
  check: <FileCheck className="h-3.5 w-3.5" />,
  transfer: <Landmark className="h-3.5 w-3.5" />,
  app: <Smartphone className="h-3.5 w-3.5" />,
  other: <Wallet className="h-3.5 w-3.5" />,
}

export function PendingPill({ small = false }: { readonly small?: boolean }) {
  return (
    <span className={`inline-flex flex-shrink-0 items-center gap-1 whitespace-nowrap rounded-full bg-amber-100 font-semibold text-amber-800 ring-1 ring-amber-200 ${small ? 'px-1.5 py-0.5 text-[10px]' : 'px-2 py-0.5 text-[11px]'}`}>
      <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
      Por cobrar
    </span>
  )
}

/**
 * En lugar de "¿Ya te pagaron?" mientras el trabajo sigue en curso: solo se
 * cobra cerrado. Con la compañía que paga al terminar (o sin compañía) queda
 * cobrado al cerrarlo; si paga después, va a Cobros.
 */
export function CollectOnClose({ paidOnClose }: { readonly paidOnClose: boolean }) {
  return (
    <p className="flex items-start gap-2 rounded-xl bg-ink/[0.04] px-3 py-2.5 text-[12px] leading-relaxed text-ink-2">
      <Lock className="mt-0.5 h-3.5 w-3.5 flex-shrink-0 text-ink-3" aria-hidden />
      <span>{paidOnClose ? 'Al cerrar el trabajo queda cobrado.' : 'Queda por cobrar: lo cobras cuando cierres el trabajo.'}</span>
    </p>
  )
}

/** Color del $/h comparado con el promedio: verde si está arriba, ámbar si está abajo */
export function RateBadge({ rate, average }: { readonly rate: number; readonly average?: number }) {
  let tone = 'bg-ink/[0.06] text-ink'
  if (average && average > 0) {
    if (rate >= average * 1.05) tone = 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200'
    else if (rate < average * 0.9) tone = 'bg-amber-50 text-amber-800 ring-1 ring-amber-200'
  }
  return (
    <span className={`inline-flex items-center rounded-md px-1.5 py-0.5 text-[11px] font-bold tabular-nums ${tone}`}>
      ${rate.toFixed(2)}/h
    </span>
  )
}

/** "Hoy", "Ayer" o "sáb 10 oct" */
export function relativeDayLabel(dateKey: string, today: string, longLabel: string): string {
  if (dateKey === today) return 'Hoy'
  const [y, m, d] = today.split('-').map(Number)
  const yesterday = new Date(Date.UTC(y, m - 1, d - 1)).toISOString().slice(0, 10)
  if (dateKey === yesterday) return 'Ayer'
  return longLabel
}
