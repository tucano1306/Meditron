'use client'

import { BadgeCheck, ChevronRight, CircleAlert, CircleCheck, FileSearch, NotebookText, ShieldCheck } from 'lucide-react'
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

function mineText(job: JobMatch | null, comparison: Comparison | null): string {
  if (job?.mode === 'payment') return 'Es este trabajo y la tarifa que anoté está bien'
  if (job?.mode !== 'hourly') return 'Es este trabajo'
  // El total no salió corto: lo que se confirma es lo acordado, no las horas
  if (comparison && comparison.claim > 0 && comparison.status !== 'short') {
    return `Es este trabajo y lo acordado es eso: ${comparison.faults.filter(fault => fault.sure).map(fault => `${fault.name.toLowerCase()}, ${fault.due}`).join('; ')}`
  }
  const range = job.endTime ? `${formatTime12(job.startTime)} → ${formatTime12(job.endTime)}, ` : ''
  return `Es este trabajo y mis horas están bien: ${range}${((job.duration ?? 0) / 3600).toFixed(2)} h`
}

/** La propina en cash es del mismo monto que la de la compañía: ¿es la misma? Sin saberlo se contaría dos veces */
function CashTipQuestion({ amount, answer, onAnswer }: { readonly amount: number; readonly answer: boolean | null; readonly onAnswer: (same: boolean) => void }) {
  const options = [{ value: true, label: 'Sí, es la misma' }, { value: false, label: 'No, son dos' }]
  return (
    <div className={`rounded-lg border p-2.5 text-[13px] leading-snug text-ink ${answer === null ? 'border-ink/[0.16]' : 'border-emerald-300 bg-emerald-50'}`}>
      <p>Tienes <b>{formatCurrency(amount)}</b> de propina en cash y la hoja paga <b>{formatCurrency(amount)}</b> de Gratuity. ¿Es la misma propina?</p>
      <div className="mt-2 grid grid-cols-2 gap-1.5">
        {options.map(({ value, label }) => (
          <button key={label} type="button" aria-pressed={answer === value} onClick={() => onAnswer(value)} className={`rounded-lg py-2 text-[13px] font-semibold touch-manipulation ${answer === value ? 'bg-brand text-white' : 'bg-white text-ink ring-1 ring-ink/[0.16]'}`}>{label}</button>
        ))}
      </div>
      {answer !== null && <p className="mt-1.5 text-[12px] text-ink-2">{answer ? 'Al guardar pasa de cash a Gratuity: no se cuenta dos veces.' : 'Se quedan las dos: la de cash y la de la compañía.'}</p>}
    </div>
  )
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
  /** Abre tu trabajo encima de la revisión */
  readonly onViewJob?: () => void
  /** Abre otro trabajo del reporte, por su Conf# */
  readonly onViewTrip?: (conf: string) => void
}

const viewButton = 'flex w-full items-center justify-center gap-2 rounded-lg border border-ink/[0.16] py-2.5 text-[13px] font-semibold text-ink hover:bg-ink/[0.04] touch-manipulation'

export function AuditChecklist({ audit, trip, job, comparison, confirmed, onConfirm, onViewSheet, onViewJob, onViewTrip }: AuditChecklistProps) {
  const short = comparison !== null && comparison.claim > 0
  const questions: Record<'sheet' | 'mine', string> = {
    sheet: `Miré la hoja y los montos son esos: Trip Total ${formatCurrency(tripTotal(trip))}`,
    mine: mineText(job, comparison),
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
                  <span className="min-w-0">
                    {check.text}
                    {check.see && onViewTrip && (
                      <button type="button" onClick={() => onViewTrip(check.see ?? '')} className="mt-1 flex items-center gap-0.5 rounded-lg bg-brand-soft px-2.5 py-1.5 text-[12px] font-semibold text-brand hover:brightness-95 touch-manipulation">
                        Ver el {check.see}<ChevronRight className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )
      })}

      {(onViewSheet || onViewJob) && (
        <div className={onViewSheet && onViewJob ? 'grid grid-cols-2 gap-2' : ''}>
          {onViewSheet && <button type="button" onClick={onViewSheet} className={viewButton}><FileSearch className="h-4 w-4" />Ver la hoja</button>}
          {onViewJob && <button type="button" onClick={onViewJob} className={viewButton}><NotebookText className="h-4 w-4" />Ver mi trabajo</button>}
        </div>
      )}

      {(audit.needs.length > 0 || audit.cashTip !== null) && (
        <div className="space-y-1.5">
          <div className="text-[12px] font-bold text-ink">Confírmalo tú</div>
          {audit.cashTip !== null && <CashTipQuestion amount={audit.cashTip} answer={confirmed.sameTip} onAnswer={sameTip => onConfirm({ ...confirmed, sameTip })} />}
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
          <span><b>{short ? 'No reclames todavía.' : 'Falta tu confirmación.'}</b> Si algo no es así, corrige el monto aquí abajo o abre tu trabajo y corrígelo: la revisión no se pierde. Sin confirmar no se guarda.</span>
        </p>
      )}
      {audit.verdict === 'proven' && comparison && (
        <p className="rounded-lg bg-red-50 px-2.5 py-2 text-[12px] leading-relaxed text-red-900">
          <b>Diferencia comprobada: pagaron {formatCurrency(comparison.claim)} menos.</b> {comparison.status === 'short' && comparison.faults.every(fault => !fault.sure)
            ? 'Pregúntale a la compañía con la hoja en la mano: puede haber una razón que la hoja no dice, como un descanso sin pago, los minutos antes de la recogida o un tiempo acordado.'
            : 'Guárdalo y después puedes pedir por correo que lo revisen.'}
        </p>
      )}
      {audit.verdict === 'ok' && (
        <p className="flex items-center gap-1.5 text-[12px] font-semibold text-emerald-800"><BadgeCheck className="h-3.5 w-3.5 flex-shrink-0" />{job ? 'Revisado: no hay nada que reclamar' : 'La hoja está comprobada'}</p>
      )}
    </section>
  )
}
