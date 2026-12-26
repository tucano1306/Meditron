'use client'

import { useState, type ReactNode } from 'react'
import { BadgeCheck, ChevronDown, ChevronRight, CircleAlert, Info, Link2, PenLine, Plus } from 'lucide-react'
import {
  modeOfTrip, REPORT_LIMITS, reportOnlyLines, sheetTotal, unreadAmount,
  type Comparison, type JobMatch, type JobMode, type ReportLine, type ReportTrip,
} from '@/lib/payroll-report'
import type { Audit } from '@/lib/payroll-audit'
import type { MatchResult } from '@/lib/payroll-match'
import { formatKeyShort, formatTime12 } from '@/lib/report-format'
import { formatCurrency } from '@/lib/utils'
import { CompareTable } from '../CompareTable'
import { JobNumber } from '../JobNumber'
import { TimeField, formatTimeValue } from '../TimeField'
import { PAY_ACCENT } from '../payment/shared'
import { parseAmount } from '../fare/shared'
import { AuditChecklist } from './AuditChecklist'
import { FaultList } from './FaultList'
import { isSaved, savesHere, canSave, type ReviewItem } from './report-review'
import { shownColor } from '@/lib/display'

// Un viaje del reporte de pago: cómo quedó frente a tu trabajo y, al abrirlo,
// la cuenta línea por línea con el esquema del reporte.

const MODE_LABEL: Record<JobMode, string> = { hourly: 'Por Hora', payment: 'Por Pago' }

function Pill({ tone, icon, children }: { readonly tone: string; readonly icon?: ReactNode; readonly children: ReactNode }) {
  return <span className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold ${tone}`}>{icon}{children}</span>
}

/** Cómo quedó el trabajo frente a la hoja: Cuadra, comprobado, por comprobar… */
export function StatusPill({ comparison, audit }: { readonly comparison: Comparison; readonly audit: Pick<Audit, 'unread' | 'verdict'> }) {
  const { status, diff, claim } = comparison
  // Falta una línea por leer: es de la app, no de la compañía
  if (audit.unread !== null) return <Pill tone="bg-amber-100 text-amber-800" icon={<CircleAlert className="h-3 w-3" />}>Falta leer bien la hoja</Pill>
  // Nada se da por bueno, ni por malo, hasta que pase la auditoría
  if (audit.verdict === 'pending') return <Pill tone="bg-amber-100 text-amber-800" icon={<CircleAlert className="h-3 w-3" />}>Por comprobar{claim > 0 ? ` −${formatCurrency(claim)}` : ''}</Pill>
  // Aunque el total cuadre o salga de más: con extras sin anotar o el mínimo de horas, no se ve lo que falta
  if (claim > 0) return <Pill tone="bg-red-100 text-red-700" icon={<BadgeCheck className="h-3 w-3" />}>Comprobado −{formatCurrency(claim)}</Pill>
  if (status === 'match') return <Pill tone="bg-emerald-100 text-emerald-800" icon={<BadgeCheck className="h-3 w-3" />}>Cuadra</Pill>
  if (status === 'rounding') return <Pill tone="bg-emerald-50 text-emerald-800 ring-1 ring-emerald-200">Redondeo de horas {diff > 0 ? '+' : '−'}{formatCurrency(Math.abs(diff))}</Pill>
  if (status === 'missing') return <Pill tone="bg-sky-100 text-sky-800">+{formatCurrency(diff)} sin anotar</Pill>
  return <Pill tone="bg-sky-100 text-sky-800">Pagaron {formatCurrency(diff)} más</Pill>
}

/** Un trabajo tuyo que puede ser el de la hoja: se mira antes de decir que sí */
function CandidateRow({ job, onView, onPick }: { readonly job: JobMatch; readonly onView: () => void; readonly onPick: () => void }) {
  return (
    <div className="flex items-stretch overflow-hidden rounded-lg border border-ink/[0.12] bg-white">
      <button type="button" onClick={onView} className="flex min-w-0 flex-1 items-center gap-2.5 px-3 py-2 text-left hover:bg-ink/[0.03] touch-manipulation">
        <span className="h-2.5 w-2.5 flex-shrink-0 rounded-full" style={{ backgroundColor: shownColor(job.company.color) }} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13px] font-semibold text-ink">{job.company.name} · {formatKeyShort(job.date)} · {formatTime12(job.startTime)}</span>
          <span className="block truncate text-[11px] text-ink-2">{job.jobNumber ? `Tiene el número ${job.jobNumber}` : 'Sin número'} · {MODE_LABEL[job.mode]} · <span className="font-semibold text-ink underline underline-offset-2">Verlo</span></span>
        </span>
      </button>
      <button type="button" onClick={onPick} className="inline-flex flex-shrink-0 items-center gap-1 border-l border-ink/[0.09] px-3 text-[12px] font-semibold hover:bg-brand/[0.05] touch-manipulation" style={{ color: PAY_ACCENT }}><Link2 className="h-3.5 w-3.5" />Es este</button>
    </div>
  )
}

function SheetAmount({ label, value, strong = false, onChange }: { readonly label: string; readonly value: string; readonly strong?: boolean; readonly onChange: (value: string) => void }) {
  return (
    <label className={`flex items-center justify-between gap-3 text-[13px] text-ink ${strong ? 'border-t border-ink/[0.09] pt-1.5 font-bold' : ''}`}>
      <span className="min-w-0 truncate">{label}</span>
      <span className="relative w-28 flex-shrink-0">
        <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[13px] text-ink-3">$</span>
        <input
          type="number" inputMode="decimal" step="0.01" value={value} onChange={e => onChange(e.target.value)}
          className="w-full rounded-lg border border-ink/[0.16] bg-white py-1.5 pl-6 pr-2 text-right font-semibold tabular-nums text-ink focus:border-brand focus:outline-none"
          style={{ fontSize: '16px' }}
        />
      </span>
    </label>
  )
}

/** Las líneas que más se quedan sin leer, con la sección en que las pone la hoja */
const MISSING_LINES: readonly Pick<ReportLine, 'section' | 'label'>[] = [
  { section: 'trip_gratuity', label: 'Gratuity' },
  { section: 'other', label: 'Drive Time' },
  { section: 'other', label: 'Otro pago' },
]

/** Corregir lo que la IA no leyó bien: un monto, una línea que falta o el Trip Total */
function LineEditor({ trip, onChange }: { readonly trip: ReportTrip; readonly onChange: (trip: ReportTrip) => void }) {
  const [drafts, setDrafts] = useState(() => trip.lines.map(line => String(line.amount)))
  const [total, setTotal] = useState(() => (trip.printedTotal === null ? '' : String(trip.printedTotal)))
  const change = (patch: Partial<ReportTrip>) => onChange({ ...trip, complete: true, doubts: [...new Set([...trip.doubts, 'Cambiaste un monto a mano'])], ...patch })
  const edit = (index: number, value: string) => {
    setDrafts(list => list.map((draft, i) => (i === index ? value : draft)))
    const amount = parseAmount(value)
    if (amount !== null) change({ lines: trip.lines.map((line, i) => (i === index ? { ...line, amount } : line)) })
  }
  const editTotal = (value: string) => {
    setTotal(value)
    const printedTotal = parseAmount(value)
    if (printedTotal !== null) change({ printedTotal })
  }
  // Se propone con lo que falta para el Trip Total
  const add = (line: Pick<ReportLine, 'section' | 'label'>) => {
    const amount = Math.max(0, unreadAmount(trip) ?? 0)
    setDrafts(list => [...list, amount > 0 ? String(amount) : ''])
    change({ lines: [...trip.lines, { ...line, percent: null, hours: null, rate: null, amount }] })
  }
  const unread = unreadAmount(trip)
  return (
    <div className="space-y-1.5 rounded-lg border border-ink/[0.12] p-2.5">
      <p className="text-[12px] text-ink-2">Escribe cada monto como sale en la hoja:</p>
      {trip.lines.map((line, i) => <SheetAmount key={i} label={line.label} value={drafts[i] ?? ''} onChange={value => edit(i, value)} />)}
      {trip.lines.length < REPORT_LIMITS.lines && (
        <div className="flex flex-wrap items-center gap-1.5 py-1">
          <span className="text-[12px] text-ink-2">Falta:</span>
          {MISSING_LINES.map(line => (
            <button key={line.label} type="button" onClick={() => add(line)} className="flex items-center gap-1 rounded-full bg-ink/[0.06] px-2.5 py-1.5 text-[12px] font-semibold text-ink hover:bg-ink/[0.1] touch-manipulation"><Plus className="h-3.5 w-3.5" />{line.label}</button>
          ))}
        </div>
      )}
      <SheetAmount strong label="Trip Total de la hoja" value={total} onChange={editTotal} />
      {unread !== null && <p className="text-[12px] font-semibold text-amber-800">{unread > 0 ? `Faltan ${formatCurrency(unread)} para el Trip Total.` : `Sobran ${formatCurrency(-unread)} para el Trip Total.`}</p>}
    </div>
  )
}

/** Para llevar la pantalla a la tarjeta de un viaje */
export const tripCardId = (conf: string) => `reporte-${conf}`

interface ReportTripCardProps {
  readonly item: ReviewItem
  readonly comparison: Comparison | null
  readonly audit: Audit
  readonly companies: MatchResult['companies']
  /** La compañía del reporte */
  readonly reportCompany: string
  /** Trabajos que ya se cotejan con otro número */
  readonly taken: ReadonlySet<string>
  /** Desplegado (lo lleva la revisión: al volver a ella siguen abiertos los que tenías) */
  readonly open: boolean
  readonly onOpenChange: (open: boolean) => void
  readonly onChange: (patch: Partial<ReviewItem>) => void
  /** Ver la foto de la hoja de este trabajo */
  readonly onViewSheet?: () => void
  /** Ver un trabajo tuyo encima de la revisión */
  readonly onViewJob: (job: JobMatch) => void
  /** Ver otro trabajo del reporte, por su Conf# */
  readonly onViewTrip: (conf: string) => void
}

export function ReportTripCard({ item, comparison, audit, companies, reportCompany, taken, open, onOpenChange, onChange, onViewSheet, onViewJob, onViewTrip }: ReportTripCardProps) {
  const { trip, job, match } = item
  // Su número es de un trabajo de otra compañía: no se toca desde este reporte
  const otherCompany = job ? null : match.otherCompany ?? null
  const [editing, setEditing] = useState(false)
  const paid = sheetTotal(trip)
  const saved = isSaved(item)
  const saveable = canSave(item)
  const pending = audit.verdict === 'pending'
  const mode = job?.mode ?? item.createIn?.mode ?? modeOfTrip(trip) ?? 'hourly'
  const route = [trip.pickup, trip.dropoff].filter(Boolean).join(' → ')
  const targets = companies[mode]
  const missing = trip.date === null ? 'Falta el día' : 'Falta la hora'
  const candidates = match.candidates.filter(candidate => !taken.has(candidate.id))
  // Sin saber si es por hora o por viaje, se elige al agregarlo
  const unknownMode = modeOfTrip(trip) === null

  const add = () => onChange({ create: true })
  const setTrip = (next: ReportTrip) => onChange({ trip: next })
  // Con otros montos hay que volver a mirar la hoja
  const setLines = (next: ReportTrip) => onChange({ trip: next, confirmed: { ...item.confirmed, sheet: false } })

  return (
    <article id={tripCardId(trip.conf)} className={`scroll-mt-2 rounded-xl border ${item.selected ? 'border-brand/[0.45] bg-brand/[0.03]' : 'border-ink/[0.12] bg-white'}`}>
      <div className="flex items-center gap-3 px-3 py-3">
        <input
          type="checkbox"
          checked={item.selected}
          disabled={!saveable || pending}
          onChange={e => onChange({ selected: e.target.checked })}
          aria-label={`Guardar lo que pagaron en el trabajo ${trip.conf}`}
          className="h-5 w-5 flex-shrink-0 disabled:opacity-40"
          style={{ accentColor: PAY_ACCENT }}
        />
        <button type="button" onClick={() => onOpenChange(!open)} aria-expanded={open} className="flex min-w-0 flex-1 items-center gap-2 text-left touch-manipulation">
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[14px] font-semibold text-ink">
              <JobNumber value={trip.conf} />
              {trip.date && <span className="font-normal text-ink-2"> · {formatKeyShort(trip.date)}</span>}
            </span>
            <span className="mt-1 flex flex-wrap items-center gap-1.5">
              {comparison && <StatusPill comparison={comparison} audit={audit} />}
              {otherCompany && <Pill tone="bg-amber-100 text-amber-800">En {otherCompany.name}</Pill>}
              {!job && !otherCompany && !item.create && <Pill tone="bg-amber-100 text-amber-800">No está en la app</Pill>}
              {!job && item.create && <Pill tone={saveable ? 'bg-brand/[0.1] text-brand' : 'bg-amber-100 text-amber-800'}>{saveable ? 'Nuevo: se agrega' : missing}</Pill>}
              <span className="text-[11px] text-ink-2">{MODE_LABEL[mode]}{trip.time ? ` · ${formatTimeValue(trip.time)}` : ''}</span>
              {saved && <span className="text-[11px] text-ink-3">Ya guardado</span>}
              {!comparison && pending && !otherCompany && <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-700"><CircleAlert className="h-3 w-3" />Mira la hoja</span>}
            </span>
          </span>
          <span className="flex-shrink-0 text-right">
            <span className="block text-[15px] font-bold tabular-nums text-ink">{formatCurrency(paid)}</span>
            {comparison && audit.unread === null && comparison.status !== 'match' && <span className="block text-[11px] tabular-nums text-ink-3">tienes {formatCurrency(comparison.registered)}</span>}
          </span>
          <ChevronDown className={`h-4 w-4 flex-shrink-0 text-ink-3 transition-transform ${open ? 'rotate-180' : ''}`} />
        </button>
      </div>

      {(open || (!job && !saveable)) && (
        <div className="space-y-2.5 border-t border-ink/[0.09] px-3 py-3">
          {otherCompany && (
            <p className="flex items-start gap-1.5 rounded-lg bg-amber-50 px-3 py-2 text-[12px] leading-relaxed text-amber-900">
              <CircleAlert className="mt-0.5 h-3.5 w-3.5 flex-shrink-0" />
              <span>
                El {trip.conf} es de un trabajo de <b>{otherCompany.name}</b> y este reporte es de <b>{reportCompany}</b>: no se guarda ni se agrega aquí, para no mezclar compañías. Si ese trabajo es de {reportCompany}, ábrelo, pásalo con «Cambiar» en su tarjeta Compañía y lee otra vez el reporte.
              </span>
            </p>
          )}
          {!job && !otherCompany && !item.create && (
            <div className="space-y-1.5">
              <p className="text-[12px] text-ink-2">
                {candidates.length > 0
                  ? 'No tienes un trabajo con este número. ¿Es uno de los que hiciste ese día?'
                  : 'No tienes un trabajo con este número ni otro sin identificar ese día.'}
              </p>
              {candidates.map(candidate => (
                <CandidateRow key={candidate.id} job={candidate} onView={() => onViewJob(candidate)} onPick={() => { onChange({ job: candidate, linked: true }); onOpenChange(true) }} />
              ))}
              {targets.length > 0 && (
                <button type="button" onClick={add} className="flex items-center gap-1.5 rounded-lg px-1 py-1 text-[13px] font-semibold touch-manipulation" style={{ color: PAY_ACCENT }}>
                  <Plus className="h-4 w-4" />{candidates.length > 0 ? 'Ninguno: agregarlo como nuevo' : 'Agregarlo a mis trabajos'}
                </button>
              )}
            </div>
          )}

          {item.create && (
            <div className="space-y-2 rounded-lg bg-brand/[0.05] p-2.5">
              {unknownMode && (
                <div className="grid grid-cols-2 gap-1.5">
                  {(['hourly', 'payment'] as const).filter(option => companies[option].length > 0).map(option => (
                    <button key={option} type="button" aria-pressed={mode === option} onClick={() => onChange({ createIn: { mode: option, companyId: companies[option][0].id } })} className={`rounded-lg py-2 text-[13px] font-semibold touch-manipulation ${mode === option ? 'bg-brand text-white' : 'bg-white text-ink ring-1 ring-ink/[0.12]'}`}>{MODE_LABEL[option]}</button>
                  ))}
                </div>
              )}
              {targets.length > 1 ? (
                <label className="block text-[12px] font-semibold text-ink">
                  Se agrega en
                  <select value={item.createIn?.companyId ?? ''} onChange={e => onChange({ createIn: { mode, companyId: e.target.value } })} className="mt-1 w-full rounded-lg border border-ink/[0.16] bg-white px-2 py-2 text-ink" style={{ fontSize: '16px' }}>
                    {targets.map(company => <option key={company.id} value={company.id}>{company.name}</option>)}
                  </select>
                </label>
              ) : <p className="text-[12px] text-ink-2">Se agrega en <b className="text-ink">{targets[0]?.name}</b> con lo que dice el reporte.</p>}
              <div className="grid grid-cols-2 gap-2">
                  <label className="block text-[12px] font-semibold text-ink">
                    Día
                    <input type="date" value={trip.date ?? ''} onChange={e => setTrip({ ...trip, date: e.target.value || null })} className="mt-1 w-full rounded-lg border border-ink/[0.16] bg-white px-2 py-1.5 text-ink" style={{ fontSize: '16px' }} />
                  </label>
                  <div className="text-[12px] font-semibold text-ink">
                    Hora
                    <TimeField value={trip.time ?? ''} onChange={time => setTrip({ ...trip, time })} title="¿A qué hora empezó?" accent={PAY_ACCENT} className="mt-1 w-full rounded-lg border border-ink/[0.16] bg-white px-2 py-1.5" />
                  </div>
              </div>
              <button type="button" onClick={() => onChange({ create: false })} className="text-[12px] font-semibold text-ink-2 underline underline-offset-2 touch-manipulation">No agregarlo</button>
            </div>
          )}

          {open && (
            <>
              {job ? (
                <button type="button" onClick={() => onViewJob(job)} className="flex w-full items-center gap-2 rounded-lg border border-ink/[0.12] px-3 py-2 text-left hover:bg-ink/[0.03] touch-manipulation">
                  <span className="min-w-0 flex-1 text-[12px] leading-relaxed text-ink-2">
                    <b className="text-ink">{job.company.name}</b> · {formatKeyShort(job.date)} · {formatTime12(job.startTime)}{route && ` · ${route}`}
                  </span>
                  <span className="inline-flex flex-shrink-0 items-center text-[12px] font-semibold" style={{ color: PAY_ACCENT }}>Ver<ChevronRight className="h-3.5 w-3.5" /></span>
                </button>
              ) : route && <p className="text-[12px] leading-relaxed text-ink-2">{route}</p>}
              {item.linked && (
                <p className="text-[12px] text-ink-2">
                  Lo elegiste tú: se le pone el número {trip.conf}.{' '}
                  <button type="button" onClick={() => onChange({ job: null, linked: false, confirmed: { ...item.confirmed, mine: false } })} className="font-semibold text-ink underline underline-offset-2">Cambiar</button>
                </p>
              )}

              <div className="overflow-hidden rounded-lg bg-ink/[0.03]">
                <CompareTable lines={comparison ? comparison.lines : reportOnlyLines(trip, mode)} registered={comparison?.registered ?? null} paid={paid} unread={audit.unread} />
              </div>

              {job?.note && <p className="rounded-lg bg-ink/[0.04] px-3 py-2 text-[12px] leading-relaxed text-ink"><b>Tu nota:</b> {job.note}</p>}

              {comparison && <FaultList faults={comparison.faults.filter(fault => fault.sure)} />}

              {comparison && comparison.reasons.length > 0 && (
                <div className="rounded-lg bg-amber-50 px-3 py-2 text-[12px] leading-relaxed text-amber-900">
                  <span className="flex items-center gap-1.5 font-semibold"><Info className="h-3.5 w-3.5" />{comparison.claim > 0 && pending ? 'Qué no es igual' : 'Por qué no cuadra'}</span>
                  <ul className="mt-1 list-disc space-y-0.5 pl-5">{comparison.reasons.map(reason => <li key={reason}>{reason}</li>)}</ul>
                </div>
              )}
              {job && !savesHere(job) && <p className="text-[12px] text-ink-2">{job.company.name} no paga un % del viaje: aquí lo comparas y el pago lo anotas en Cobros.</p>}
              {/* De otra compañía no se guarda nada aquí: no hay nada que confirmar ni corregir */}
              {!otherCompany && (
                <AuditChecklist audit={audit} trip={trip} job={job} comparison={comparison} confirmed={item.confirmed} onConfirm={confirmed => onChange({ confirmed })} onFixSheet={() => setEditing(true)} onViewSheet={onViewSheet} onViewJob={job ? () => onViewJob(job) : undefined} onViewTrip={onViewTrip} />
              )}
              {!otherCompany && (editing
                ? <LineEditor trip={trip} onChange={setLines} />
                : trip.lines.length > 0 && audit.unread === null && (
                  <button type="button" onClick={() => setEditing(true)} className="flex items-center gap-1.5 text-[12px] font-semibold text-ink-2 hover:text-ink touch-manipulation">
                    <PenLine className="h-3.5 w-3.5" />¿Se leyó mal un monto? Corregirlo
                  </button>
                ))}
            </>
          )}
        </div>
      )}
    </article>
  )
}
