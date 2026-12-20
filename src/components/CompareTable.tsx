'use client'

import { formatHoursHM, formatWorked } from '@/lib/display'
import { BadgeCheck } from 'lucide-react'
import { SAME_MONEY, round2 } from '@/lib/job-pay'
import type { CompareLine } from '@/lib/payroll-report'
import { formatCurrency } from '@/lib/utils'

// Un trabajo con el esquema del reporte de pago de la compañía: cada parte con
// lo que tienes tú y, si ya se sabe, lo que pagaron, y abajo el Trip Total.

/** "Cuadra", "Pagaron $12.50 menos" o "Pagaron $12.50 más" */
export function PayDiffText({ diff, tipPending = false, className = '' }: {
  readonly diff: number
  /** Falta decir si la propina en cash es la que paga la compañía: todavía no se sabe si cuadra */
  readonly tipPending?: boolean
  readonly className?: string
}) {
  if (tipPending) return <span className={`font-semibold text-amber-800 ${className}`}>Falta decir si la propina es la misma</span>
  if (Math.abs(diff) < SAME_MONEY) {
    return <span className={`inline-flex items-center gap-1 font-semibold text-emerald-700 ${className}`}><BadgeCheck className="h-3.5 w-3.5" />Cuadra</span>
  }
  return (
    <span className={`font-semibold ${diff < 0 ? 'text-red-600' : 'text-sky-700'} ${className}`}>
      Pagaron {formatCurrency(Math.abs(diff))} {diff < 0 ? 'menos' : 'más'}
    </span>
  )
}

const amountText = (value: number | null) => (value === null ? '—' : formatCurrency(value))

/** Color de lo pagado: igual, menos o más de lo que tienes */
function paidTone(diff: number): string {
  if (Math.abs(diff) < SAME_MONEY) return 'text-emerald-700'
  return diff < 0 ? 'text-red-600' : 'text-sky-700'
}

interface CompareTableProps {
  readonly lines: readonly CompareLine[]
  /** Total que tienes; null si el trabajo no está en la app (solo se ve lo pagado) */
  readonly registered: number | null
  /** Total que pagaron; null si todavía no se sabe (solo se ve lo tuyo) */
  readonly paid: number | null
  /** Se sabe lo pagado de cada parte (false: solo el total) */
  readonly paidByLine?: boolean
  /** Lo que falta por leer de la hoja: no se dice que algo no lo pagaron */
  readonly unread?: number | null
}

export function CompareTable({ lines, registered, paid, paidByLine = true, unread = null }: CompareTableProps) {
  const both = registered !== null && paid !== null
  const tone = (diff: number) => (both && unread === null ? paidTone(diff) : 'text-ink')
  const paidText = (value: number | null) => (value === null && unread !== null ? '¿?' : amountText(value))
  const cell = 'whitespace-nowrap py-1.5 pl-2 text-right align-middle text-[13px] tabular-nums'
  const total = 'whitespace-nowrap py-1.5 pl-2 text-right text-[14px] font-bold tabular-nums'

  return (
    <table className="w-full border-collapse text-left">
      {both && (
        <thead>
          <tr className="text-[10px] uppercase tracking-wide text-ink-3">
            <th className="pl-2.5 pt-1.5"><span className="sr-only">Parte del pago</span></th>
            <th scope="col" className="pl-2 pt-1.5 text-right font-semibold">Tú</th>
            <th scope="col" className="pl-2 pr-2.5 pt-1.5 text-right font-semibold">Pagaron</th>
          </tr>
        </thead>
      )}
      <tbody className="divide-y divide-ink/[0.06]">
        {lines.map(line => (
          <tr key={line.key}>
            <th scope="row" className="py-1.5 pl-2.5 align-middle font-normal">
              <span className="block text-[12px] font-semibold leading-tight text-ink">{line.name}</span>
              <span className="block text-[11px] leading-tight text-ink-2">{line.help}</span>
              {line.guarantee && (
                <span className="mt-0.5 block text-[11px] font-semibold leading-tight text-emerald-800">
                  {line.guarantee.worked === null ? '' : `Trabajaste ${line.guarantee.seconds === undefined ? formatHoursHM(line.guarantee.worked) : formatWorked(line.guarantee.seconds)}: `}{formatCurrency(line.guarantee.workedPay)} + {formatCurrency(line.guarantee.added)} de garantía
                </span>
              )}
            </th>
            {registered !== null && <td className={`${cell} ${both ? '' : 'pr-2.5'} ${line.mine === null ? 'text-ink-4' : 'font-semibold text-ink'}`}>{amountText(line.mine)}</td>}
            {paid !== null && (
              <td className={`${cell} pr-2.5 ${line.paid === null ? 'text-ink-4' : `font-semibold ${tone(line.diff)}`}`}>
                {paidByLine ? paidText(line.paid) : ''}
              </td>
            )}
          </tr>
        ))}
        {unread !== null && (
          <tr className="bg-amber-50">
            <th scope="row" className="py-1.5 pl-2.5 text-[12px] font-semibold text-amber-900">{unread > 0 ? 'Sin leer en la hoja' : 'Leído de más en la hoja'}</th>
            {registered !== null && <td />}
            {paid !== null && <td className={`${cell} pr-2.5 font-semibold text-amber-900`}>{formatCurrency(Math.abs(unread))}</td>}
          </tr>
        )}
      </tbody>
      <tfoot>
        <tr className="bg-ink/[0.05]">
          <th scope="row" className="whitespace-nowrap py-1.5 pl-2.5 text-[11px] font-bold uppercase tracking-wide text-ink">Trip Total</th>
          {registered !== null && <td className={`${total} ${both ? '' : 'pr-2.5'} text-ink`}>{formatCurrency(registered)}</td>}
          {paid !== null && <td className={`${total} pr-2.5 ${tone(round2(paid - (registered ?? 0)))}`}>{formatCurrency(paid)}</td>}
        </tr>
      </tfoot>
    </table>
  )
}
