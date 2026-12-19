'use client'

import { BadgeCheck, CircleAlert, CircleCheck, FileSearch, ShieldCheck } from 'lucide-react'
import type { Audit, AuditArea, AuditConfirm } from '@/lib/payroll-audit'
import { tripTotal, type Comparison, type JobMatch, type ReportTrip } from '@/lib/payroll-report'
import { formatTime12 } from '@/lib/report-format'
import { formatCurrency } from '@/lib/utils'
import { PAY_ACCENT } from '../payment/shared'

// La auditoría de un trabajo del reporte: lo que la app comprobó, lo que solo
// puede confirmar el usuario y si la diferencia ya está comprobada.

const AREAS: readonly { key: AuditArea; title: string }[] = [
  { key: 'sheet', title: 'La hoja' },
  { key: 'job', title: 'Que sea el mismo trabajo' },
  { key: 'mine', title: 'Lo que tienes anotado' },
]

function mineText(job: JobMatch | null): string {
  if (job?.mode === 'payment') return 'Es este trabajo y la tarifa que anoté está bien'
  if (job?.mode !== 'hourly') return 'Es este trabajo'
  const range = job.endTime ? `${formatTime12(job.startTime)} → ${formatTime12(job.endTime)}, ` : ''
  return `Es este trabajo y mis horas están bien: ${range}${((job.duration ?? 0) / 3600).toFixed(2)} h`
}

interface AuditChecklistProps {
  readonly audit: Audit
  readonly trip: ReportTrip
  readonly job: JobMatch | null
  readonly comparison: Comparison | null
  readonly confirmed: AuditConfirm
  readonly onConfirm: (confirmed: AuditConfirm) => void
  /** Abre la foto de la hoja de este trabajo */
  readonly onViewSheet?: () => void
}

export function AuditChecklist({ audit, trip, job, comparison, confirmed, onConfirm, onViewSheet }: AuditChecklistProps) {
  const short = comparison?.status === 'short'
  const questions: Record<keyof AuditConfirm, string> = {
    sheet: `Miré la hoja y los montos son esos: Trip Total ${formatCurrency(tripTotal(trip))}`,
    mine: mineText(job),
  }
  return (
    <section className="space-y-2.5 rounded-xl border border-ink/[0.12] bg-white p-3">
      <h4 className="flex items-center gap-1.5 text-[13px] font-bold text-ink"><ShieldCheck className="h-4 w-4 text-brand" />Auditoría de este trabajo</h4>

      {AREAS.map(({ key, title }) => {
        const checks = audit.checks.filter(check => check.area === key)
        if (checks.length === 0) return null
        return (
          <div key={key}>
            <div className="text-[11px] font-semibold text-ink-2">{title}</div>
            <ul className="mt-0.5 space-y-0.5">
              {checks.map(check => (
                <li key={check.text} className={`flex items-start gap-1.5 text-[12px] leading-snug ${check.ok ? 'text-ink' : 'font-semibold text-amber-800'}`}>
                  {check.ok
                    ? <CircleCheck className="mt-px h-3.5 w-3.5 flex-shrink-0 text-emerald-600" aria-label="Comprobado" />
                    : <CircleAlert className="mt-px h-3.5 w-3.5 flex-shrink-0 text-amber-600" aria-label="Míralo tú" />}
                  <span className="min-w-0">{check.text}</span>
                </li>
              ))}
            </ul>
          </div>
        )
      })}

      {onViewSheet && (
        <button type="button" onClick={onViewSheet} className="flex w-full items-center justify-center gap-2 rounded-lg border border-ink/[0.16] py-2.5 text-[13px] font-semibold text-ink hover:bg-ink/[0.04] touch-manipulation">
          <FileSearch className="h-4 w-4" />Ver la hoja y comparar
        </button>
      )}

      {audit.needs.length > 0 && (
        <div className="space-y-1.5">
          <div className="text-[12px] font-bold text-ink">Confírmalo tú</div>
          {audit.needs.map(need => (
            <label key={need} className={`flex items-start gap-2.5 rounded-lg border p-2.5 text-[13px] leading-snug text-ink touch-manipulation ${confirmed[need] ? 'border-emerald-300 bg-emerald-50' : 'border-ink/[0.16]'}`}>
              <input type="checkbox" checked={confirmed[need]} onChange={e => onConfirm({ ...confirmed, [need]: e.target.checked })} className="h-5 w-5 flex-shrink-0" style={{ accentColor: PAY_ACCENT }} />
              <span className="min-w-0">{questions[need]}</span>
            </label>
          ))}
        </div>
      )}

      {audit.verdict === 'pending' && (
        <p className="flex items-start gap-1.5 rounded-lg bg-amber-50 px-2.5 py-2 text-[12px] leading-relaxed text-amber-900">
          <CircleAlert className="mt-0.5 h-3.5 w-3.5 flex-shrink-0" />
          <span><b>{short ? 'No reclames todavía.' : 'Falta tu confirmación.'}</b> Si algo no es así, corrige el monto aquí abajo o tus datos en el trabajo. Sin confirmar no se guarda.</span>
        </p>
      )}
      {audit.verdict === 'proven' && comparison && (
        <p className="rounded-lg bg-red-50 px-2.5 py-2 text-[12px] leading-relaxed text-red-900">
          <b>Diferencia comprobada: pagaron {formatCurrency(Math.abs(comparison.gap))} menos.</b> Pregúntale a la compañía con la hoja en la mano: puede haber una razón que la hoja no dice, como un descanso sin pago o un tiempo acordado.
        </p>
      )}
      {audit.verdict === 'ok' && (
        <p className="flex items-center gap-1.5 text-[12px] font-semibold text-emerald-800"><BadgeCheck className="h-3.5 w-3.5 flex-shrink-0" />{job ? 'Revisado: no hay nada que reclamar' : 'La hoja está comprobada'}</p>
      )}
    </section>
  )
}
