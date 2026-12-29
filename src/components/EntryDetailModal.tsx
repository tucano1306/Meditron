'use client'

import { useState, useRef, useEffect, useCallback } from 'react'
import { createPortal } from 'react-dom'
import {
  X, Clock, Briefcase, Car, Wrench, DollarSign, Pencil,
  AlertTriangle, BadgeCheck, ChevronRight, Trash2, CalendarDays,
  FileText, History, Building2, Coffee
} from 'lucide-react'
import {
  formatCurrency, formatDuration, formatShortDateFlorida,
  formatTimeInFlorida, getFloridaDateComponents, floridaShiftToUTC
} from '@/lib/utils'
import { breakRuleOf, companyOfEntry, overtimeRulesOf, payScopeOf, rateFor, weekLabel, type Company } from '@/lib/companies'
import { formatHM, shownColor } from '@/lib/display'
import { useCompanies } from '@/hooks/useCompanies'
import { TripSection, hasTripData, tripPayload, tripValuesOf, withRouteEstimate, type TripValues } from './TripSection'
import { AutoSaveBar } from './ui/AutoSaveBar'
import { notify } from './ui/SaveNotice'
import { usePublishExit, useSaveOnExit } from '@/hooks/useSaveOnExit'
import { changedParts, savedMessage, type ChangeField } from '@/lib/auto-save'
import { SendJobsButton } from './SendJobsEmail'
import { ReviewEmailButton } from './payroll/ReviewEmailButton'
import { JobFuelCard } from './fuel/JobFuelCard'
import { EntryTipCard } from './EntryTipCard'
import { useTipsSwitch } from './TipsToggle'
import { EditHint, TapToEdit } from './TapToEdit'
import { PayDetail } from './PayDetail'
import { PayDetailFields } from './PayDetailFields'
import { JOB_NUMBER_INPUT, JobNumber } from './JobNumber'
import { PayrollReportSheet, SavedReviewSheet } from './lazy'
import { ReportFillButton } from './payroll/ReportFillButton'
import { jobSheetIds } from './payroll/sheet-photos'
import { BackToReport } from './payroll/BackToReport'
import { useStackedEscape } from '@/hooks/useStackedEscape'
import { DRIVE_NOTE_EXAMPLE, DriveNoteHint } from './DriveNoteHint'
import { correctionNote } from '@/lib/correction-note'
import { extrasOf, followGuide, guideExtras, guideOf, vehicleFromReport, type PayExtraParts, type PayGuide } from '@/lib/pay-guide'
import { entryTotal, extrasNames, extrasPay, guaranteeFor, hasPayDetail, isRateAmount, readPaidParts, round2, SAME_MONEY } from '@/lib/job-pay'
import { cashTipToAsk, filledPay, missingPay, sheetAmounts, sheetGratuity, type SheetPay } from '@/lib/agreed-pay'
import { CashTipQuestion } from './payroll/CashTipQuestion'
import { PassengerRatingCard } from './PassengerRating'

/** Tarjeta del detalle; en modo de ver, al tocarla se edita */
// Cada sección con su color (tiempo, trabajo, pago, nota): con dimensión y fácil de distinguir
const CARD = 'card-depth block overflow-hidden rounded-xl'

/** Encabezado de una tarjeta, con el lapicito si se puede tocar para editar */
function CardHeader({ icon, title, editable }: { readonly icon: React.ReactNode; readonly title: string; readonly editable: boolean }) {
  return (
    <div className="card-head flex items-center gap-2 px-3 py-2">
      {icon}
      <span className="text-xs font-semibold text-gray-600 uppercase tracking-wide">{title}</span>
      {editable && <EditHint className="ml-auto" />}
    </div>
  )
}

// ── Types ─────────────────────────────────────────────────────────────────────

export interface ModalEntry {
  id: string
  startTime: string
  endTime: string | null
  duration: number | null
  /** Break sin pago ya descontado de `duration`, en segundos */
  breakSeconds?: number | null
  date: string
  jobNumber?: string | null
  vehicle?: string | null
  serviceType?: string | null
  observation?: string | null
  companyId?: string | null
  calculatedAmount?: number | null
  paidAmount?: number | null
  companyPaid?: number | null
  /** Driving time y propina que paga la compañía (ya van en calculatedAmount) */
  driveHours?: number | null
  drivePay?: number | null
  gratuity?: number | null
  /** Lo que suma la compañía para llegar a sus horas garantizadas (null: sin calcular) */
  guaranteePay?: number | null
  /** Lo que pagaron de cada parte según el reporte de pago */
  paidLines?: unknown
  reconciledAt?: string | null
  /** Propina (aparte del pago de la compañía) */
  tip?: number | null
  correctionPending?: boolean
  correctionNote?: string | null
  correctionResolved?: boolean
  correctionResolvedNote?: string | null
  /** Ruta del viaje (compañías con trackTrip) */
  tripFrom?: string | null
  tripTo?: string | null
  tripMiles?: number | null
  tripMinutes?: number | null
  tripRoundTrip?: boolean | null
  tripPhotoCount?: number | null
  /** Última vez que se envió por correo (p. ej. a la oficina) y a quién */
  emailedAt?: string | null
  emailedTo?: string | null
  updatedAt?: string | null
  createdAt?: string | null
}

interface EntryDetailModalProps {
  readonly entry: ModalEntry
  readonly hourlyRate?: number
  /** Abre el modal directamente en modo edición (al tocar "Editar" en la tarjeta). */
  readonly startInEditMode?: boolean
  /** Abierto encima de la revisión del reporte de pago: se vuelve a ella al cerrarlo */
  readonly fromReport?: boolean
  /** Lo que dice la hoja de este trabajo: se ve en su tarjeta, junto a lo tuyo */
  readonly sheet?: SheetPay | null
  /** Lo que dice el botón para volver */
  readonly backLabel?: string
  readonly onClose: () => void
  readonly onUpdate: () => void
}

type ActiveTab = 'detail' | 'corrections'

// ── Helpers ───────────────────────────────────────────────────────────────────

function parseTimestampFromNote(note: string | null | undefined): { ts: string; text: string } | null {
  if (!note) return null
  const re = /^\[([^\]]+)\]\s*([\s\S]*)$/
  const match = re.exec(note)
  if (match) return { ts: match[1], text: match[2].trim() }
  return { ts: '', text: note.trim() }
}

function getDiffColorClass(d: number | null): string {
  if (d === null) return ''
  return d >= 0 ? 'text-green-600' : 'text-red-600'
}

// Construye los instantes UTC de inicio/fin a partir de los campos editables,
// interpretando las horas SIEMPRE como hora de pared de Florida (con DST correcto).
// Si el fin es <= inicio se asume cruce de medianoche (turno nocturno).
const buildFloridaTimes = floridaShiftToUTC

// Calcula la duración en segundos a partir de los campos editables del formulario.
function computeDurationSeconds(date: string, start: string, end: string): number | null {
  const t = buildFloridaTimes(date, start, end)
  if (!t) return null
  return Math.floor((t.end.getTime() - t.start.getTime()) / 1000)
}

function statusBadge(pending: boolean, resolved: boolean) {
  if (pending && !resolved) {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-orange-100 text-orange-700 border border-orange-300">
        <AlertTriangle className="h-3 w-3" /> CORRECCIÓN PENDIENTE
      </span>
    )
  }
  if (resolved) {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-blue-100 text-blue-700 border border-blue-300">
        <BadgeCheck className="h-3 w-3" /> CORREGIDO
      </span>
    )
  }
  return null
}

// ── Detail Tab Sub-components ─────────────────────────────────────────────────

interface TimeSectionProps {
  readonly entry: ModalEntry
  readonly editing: boolean
  readonly editDate: string
  readonly editStart: string
  readonly editEnd: string
  readonly onDateChange: (v: string) => void
  readonly onStartChange: (v: string) => void
  readonly onEndChange: (v: string) => void
  /** Tocar la tarjeta (al verla) abre la edición */
  readonly onEdit: () => void
}

function TimeSection({ entry, editing, editDate, editStart, editEnd, onDateChange, onStartChange, onEndChange, onEdit }: TimeSectionProps) {
  const ic = 'mt-0.5 w-full px-3 py-2 text-sm border border-gray-200 rounded-lg bg-white focus:outline-none focus:ring-1 focus:ring-gray-900'
  return (
    <TapToEdit onEdit={editing ? undefined : onEdit} label="Editar la fecha y las horas" className={`${CARD} card-tone-sky`}>
      <CardHeader icon={<Clock className="h-3.5 w-3.5 text-gray-400" />} title="Tiempo" editable={!editing} />
      {editing ? (
        <div className="p-3 space-y-2">
          <div>
            <label htmlFor="edit-date" className="text-[11px] text-gray-500">Fecha</label>
            <input id="edit-date" type="date" value={editDate} onChange={e => onDateChange(e.target.value)} className={ic} style={{ fontSize: '16px' }} />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label htmlFor="edit-start" className="text-[11px] text-gray-500">Inicio</label>
              <input
                id="edit-start"
                type="text"
                inputMode="numeric"
                placeholder="HH:MM"
                value={editStart}
                onChange={e => {
                  let v = e.target.value.replaceAll(/[^0-9:]/g, '')
                  if (v.length === 2 && !v.includes(':')) v += ':'
                  if (v.length <= 5) onStartChange(v)
                }}
                className={`${ic} text-center`}
                style={{ fontSize: '16px' }}
              />
            </div>
            <div>
              <label htmlFor="edit-end" className="text-[11px] text-gray-500">Fin</label>
              <input
                id="edit-end"
                type="text"
                inputMode="numeric"
                placeholder="HH:MM"
                value={editEnd}
                onChange={e => {
                  let v = e.target.value.replaceAll(/[^0-9:]/g, '')
                  if (v.length === 2 && !v.includes(':')) v += ':'
                  if (v.length <= 5) onEndChange(v)
                }}
                className={`${ic} text-center`}
                style={{ fontSize: '16px' }}
              />
            </div>
          </div>
        </div>
      ) : (
        <div className="px-3 py-2.5 flex items-center justify-between">
          <div>
            <div className="flex items-center gap-1.5 text-xs text-gray-500">
              <CalendarDays className="h-3 w-3" />
              {formatShortDateFlorida(entry.date)}
            </div>
            <div className="text-sm font-semibold text-gray-800 mt-0.5">
              {formatTimeInFlorida(entry.startTime)}
              <span className="text-gray-400 mx-1.5">→</span>
              {entry.endTime ? formatTimeInFlorida(entry.endTime) : <span className="text-gray-400 animate-pulse">En curso</span>}
            </div>
          </div>
          {!!entry.duration && (
            <div className="text-right">
              <div className="text-xs text-gray-400">{entry.breakSeconds ? 'Pagadas' : 'Duración'}</div>
              <div className="text-sm font-bold text-gray-800">{formatDuration(entry.duration)}</div>
              {!!entry.breakSeconds && <div className="text-[11px] text-gray-500">−{Math.round(entry.breakSeconds / 60)} min de break</div>}
            </div>
          )}
        </div>
      )}
    </TapToEdit>
  )
}

// Break sin pago del turno: ponerlo o quitarlo (ajusta horas y monto al instante)
interface BreakSectionProps {
  readonly entry: ModalEntry
  readonly company: Company | null
  readonly editing: boolean
  readonly onUpdate: () => void
}

function BreakSection({ entry, company, editing, onUpdate }: BreakSectionProps) {
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const rule = breakRuleOf(company)
  const current = entry.breakSeconds ?? 0
  if (!entry.endTime || (!rule && current === 0)) return null

  const applied = current > 0
  const minutes = applied ? Math.round(current / 60) : rule?.minutes ?? 30
  const worked = (entry.duration ?? 0) + current

  const toggle = async () => {
    setSaving(true)
    setError(null)
    try {
      const res = await fetch(`/api/entries?id=${entry.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ breakMinutes: applied ? 0 : minutes }),
      })
      const data = await res.json()
      if (data.success) onUpdate()
      else setError(data.error || 'No se pudo cambiar el break')
    } catch {
      setError('Error de conexión')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="rounded-xl border border-gray-100 bg-gray-50 overflow-hidden">
      <div className="flex items-center gap-3 px-3 py-2.5">
        <span className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-lg bg-white text-gray-700 border border-gray-100">
          <Coffee className="h-4 w-4" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="text-sm font-semibold text-gray-800">Break sin pago · {minutes} min</div>
          <div className="text-xs text-gray-500">
            {applied
              ? `Trabajado ${formatHM(worked)} → se pagan ${formatHM(entry.duration ?? 0)}`
              : `No se descontó. Si lo descuentas se pagan ${formatHM(Math.max(0, worked - minutes * 60))}`}
          </div>
          {editing && <div className="text-[11px] text-gray-400">Guarda o cancela la edición para cambiarlo</div>}
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={applied}
          aria-label="Descontar el break en este turno"
          onClick={toggle}
          disabled={saving || editing}
          className={`relative h-6 w-11 flex-shrink-0 rounded-full transition-colors touch-manipulation disabled:opacity-50 ${applied ? 'bg-gray-900 dark:bg-brand' : 'bg-gray-300'}`}
        >
          <span className={`absolute top-0.5 left-0 h-5 w-5 rounded-full bg-white shadow transition-transform ${applied ? 'translate-x-[22px]' : 'translate-x-0.5'}`} />
        </button>
      </div>
      {error && <div className="px-3 pb-2.5 text-xs text-red-600">{error}</div>}
    </div>
  )
}

interface JobSectionProps {
  readonly entry: ModalEntry
  readonly company: Company
  readonly editing: boolean
  readonly jobNumber: string
  readonly vehicle: string
  readonly serviceType: string
  readonly onJobChange: (v: string) => void
  readonly onVehicleChange: (v: string) => void
  readonly onServiceChange: (v: string) => void
  /** Tocar la tarjeta (al verla) abre la edición */
  readonly onEdit: () => void
}

function JobSection({ entry, company, editing, jobNumber, vehicle, serviceType, onJobChange, onVehicleChange, onServiceChange, onEdit }: JobSectionProps) {
  const sc = 'mt-0.5 w-full px-3 py-2 text-sm border border-gray-200 rounded-lg bg-white focus:outline-none focus:ring-1 focus:ring-gray-900'
  return (
    <TapToEdit onEdit={editing ? undefined : onEdit} label="Editar los datos del trabajo" className={`${CARD} card-tone-violet`}>
      <CardHeader icon={<Briefcase className="h-3.5 w-3.5 text-gray-400" />} title="Trabajo" editable={!editing} />
      {editing ? (
        <div className="p-3 space-y-2">
          <div className="grid grid-cols-2 gap-2">
            {company.trackJobNumber && (
            <div>
              <label htmlFor="edit-job" className="text-[11px] text-gray-500">N° Trabajo</label>
              <input id="edit-job" type="text" inputMode="numeric" value={jobNumber} onChange={e => onJobChange(e.target.value)} placeholder="123456" className={`${sc} ${JOB_NUMBER_INPUT}`} />
            </div>
            )}
            {company.trackVehicle && (
            <div>
              <label htmlFor="edit-vehicle" className="text-[11px] text-gray-500">Vehículo</label>
              <select id="edit-vehicle" value={vehicle} onChange={e => onVehicleChange(e.target.value)} className={sc} style={{ fontSize: '16px' }}>
                <option value="">Ninguno</option>
                <option value="sprinter">Sprinter</option>
                <option value="mini-bus">Mini Bus</option>
                <option value="motorcoach">Motorcoach</option>
              </select>
            </div>
            )}
          </div>
          {company.trackServiceType && (
          <div>
            <label htmlFor="edit-service" className="text-[11px] text-gray-500">Tipo de servicio</label>
            <select id="edit-service" value={serviceType} onChange={e => onServiceChange(e.target.value)} className={sc} style={{ fontSize: '16px' }}>
              <option value="">Sin especificar</option>
              <option value="point-to-point">P2P (Point to Point)</option>
              <option value="hourly">Hourly</option>
            </select>
          </div>
          )}
        </div>
      ) : (
        <div className="px-3 py-2.5 flex items-center gap-4 flex-wrap">
          {entry.jobNumber && (
            <div>
              <div className="text-[10px] text-gray-400 uppercase tracking-wide">Trabajo</div>
              <JobNumber value={entry.jobNumber} className="block text-gray-900" />
            </div>
          )}
          {entry.vehicle && (
            <div>
              <div className="text-[10px] text-gray-400 uppercase tracking-wide flex items-center gap-0.5"><Car className="h-2.5 w-2.5" />Vehículo</div>
              <div className="text-sm font-semibold text-gray-700 capitalize">{entry.vehicle}</div>
            </div>
          )}
          {entry.serviceType && (
            <div>
              <div className="text-[10px] text-gray-400 uppercase tracking-wide flex items-center gap-0.5"><Wrench className="h-2.5 w-2.5" />Servicio</div>
              <div className="text-sm font-semibold text-gray-700">{entry.serviceType === 'point-to-point' ? 'P2P' : 'Hourly'}</div>
            </div>
          )}
          {!entry.jobNumber && !entry.vehicle && !entry.serviceType && (
            <span className="text-xs text-gray-400 italic">Sin información de trabajo</span>
          )}
        </div>
      )}
    </TapToEdit>
  )
}

interface AmountSectionProps {
  readonly entry: ModalEntry
  readonly showPaid: boolean
  readonly calc: number
  readonly editing: boolean
  readonly customAmount: string
  readonly paidAmount: string
  readonly onAmountChange: (v: string) => void
  readonly onPaidChange: (v: string) => void
  /** Tocar la tarjeta (al verla) abre la edición */
  readonly onEdit: () => void
}

/** El pago por partes (horas, driving time, propina y total), como en el reporte de la compañía */
function PayDetailSection({ entry, rate, showPaid, missing, sheet, cashTip, children, onEdit }: {
  readonly entry: ModalEntry
  readonly rate: number
  readonly showPaid: boolean
  /** Lo acordado con la compañía que todavía no tiene sumado */
  readonly missing: PayExtraParts | null
  readonly sheet: SheetPay | null
  /** Propina en cash que puede ser la que paga la compañía */
  readonly cashTip: number | null
  /** Con la edición abierta, sus campos */
  readonly children?: React.ReactNode
  readonly onEdit: () => void
}) {
  const editing = Boolean(children)
  const reconciled = entry.reconciledAt ? formatShortDateFlorida(entry.reconciledAt) : null
  return (
    <TapToEdit onEdit={editing ? undefined : onEdit} label="Editar el pago: horas, driving time y propina" className={`${CARD} card-tone-emerald`} guide={showPaid && !editing ? 'entry-amounts' : undefined}>
      <CardHeader icon={<DollarSign className="h-3.5 w-3.5 text-gray-400" />} title="Pago del trabajo" editable={!editing} />
      <div className="p-3">
        {editing ? children : <PayDetail entry={entry} rate={rate} trackPaid={showPaid} tipPending={cashTip !== null} />}
        {!editing && missing && (
          <p className="mt-2 rounded-lg bg-brand-soft px-2.5 py-2 text-[12px] leading-snug text-ink">
            <b>Falta sumar {formatCurrency(extrasPay(missing))}.</b> {extrasNames([missing])}. Toca aquí para ponerlo.
          </p>
        )}
        {!editing && cashTip !== null && (
          <p className="mt-2 rounded-lg bg-amber-50 px-2.5 py-2 text-[12px] leading-snug text-amber-900">
            Tienes {formatCurrency(cashTip)} de propina en cash y la compañía paga {formatCurrency(cashTip)} de Gratuity. Toca aquí para decir si es la misma.
          </p>
        )}
        {!editing && sheet && !reconciled && (
          <p className="mt-2 text-[11px] text-gray-500">{sheet.trusted ? 'Así queda al guardar la revisión del reporte.' : 'Falta comprobar la hoja en la revisión.'}</p>
        )}
        {!editing && reconciled && (
          <p className="mt-2 flex items-center gap-1 text-[11px] text-gray-500"><BadgeCheck className="h-3 w-3 text-emerald-600" />Cotejado con el reporte de pago · {reconciled}</p>
        )}
      </div>
    </TapToEdit>
  )
}

function AmountSection({ entry, showPaid, calc, editing, customAmount, paidAmount, onAmountChange, onPaidChange, onEdit }: AmountSectionProps) {
  const companyPaid = entry.companyPaid ?? null
  const hasCompanyPaid = companyPaid !== null
  const diff = hasCompanyPaid ? companyPaid - calc : null
  const diffClass = getDiffColorClass(diff)
  return (
    <TapToEdit onEdit={editing ? undefined : onEdit} label="Editar los montos" className={`${CARD} card-tone-emerald`} guide={showPaid && !editing ? 'entry-amounts' : undefined}>
      <CardHeader icon={<DollarSign className="h-3.5 w-3.5 text-gray-400" />} title="Montos" editable={!editing} />
      {editing ? (
        <div className="p-3">
          <div className={`grid gap-3 ${showPaid ? 'grid-cols-2' : 'grid-cols-1'}`}>
            <div>
              <label htmlFor="edit-calc" className="text-[11px] text-gray-500">Calculado ($)</label>
              <input id="edit-calc" type="number" inputMode="decimal" step="0.01" value={customAmount} onChange={e => onAmountChange(e.target.value)} className="mt-0.5 w-full px-3 py-2 text-sm border border-gray-200 rounded-lg bg-white focus:outline-none focus:ring-1 focus:ring-gray-900 text-right font-semibold" style={{ fontSize: '16px' }} />
            </div>
            {showPaid && (
            <div data-guide="entry-save">
              <label htmlFor="edit-paid" className="text-[11px] text-gray-500">Pagado ($)</label>
              <input id="edit-paid" type="number" inputMode="decimal" step="0.01" value={paidAmount} onChange={e => onPaidChange(e.target.value)} placeholder="0.00" className="mt-0.5 w-full px-3 py-2 text-sm border border-gray-200 rounded-lg bg-white focus:outline-none focus:ring-1 focus:ring-gray-900 text-right" style={{ fontSize: '16px' }} />
            </div>
            )}
          </div>
          {showPaid && paidAmount && Number.parseFloat(paidAmount) > 0 && (
            <div className={`mt-2 text-center py-2 rounded-lg text-sm font-bold ${Number.parseFloat(paidAmount) >= Number.parseFloat(customAmount) ? 'bg-green-50 text-green-700' : 'bg-red-50 text-red-600'}`}>
              {Number.parseFloat(paidAmount) >= Number.parseFloat(customAmount) ? '+' : ''}
              {formatCurrency(Number.parseFloat(paidAmount) - Number.parseFloat(customAmount))}
            </div>
          )}
        </div>
      ) : !showPaid ? (
        <div className="px-3 py-2.5">
          <div className="text-[10px] text-gray-400 uppercase tracking-wide">Calculado</div>
          <div className="text-sm font-bold text-gray-800 mt-0.5">{formatCurrency(calc)}</div>
        </div>
      ) : (
        <div className="grid grid-cols-3 divide-x divide-gray-100">
          <div className="px-3 py-2.5">
            <div className="text-[10px] text-gray-400 uppercase tracking-wide">Calculado</div>
            <div className="text-sm font-bold text-gray-800 mt-0.5">{formatCurrency(calc)}</div>
          </div>
          <div className="px-3 py-2.5">
            <div className="text-[10px] text-gray-400 uppercase tracking-wide">Pagado</div>
            <div className="text-sm font-semibold text-gray-600 mt-0.5">
              {entry.paidAmount == null ? <span className="text-gray-300">—</span> : formatCurrency(entry.paidAmount)}
            </div>
          </div>
          <div className="px-3 py-2.5">
            <div className="text-[10px] text-gray-400 uppercase tracking-wide">Empresa</div>
            {hasCompanyPaid && companyPaid !== null ? (
              <div>
                <div className="text-sm font-bold text-emerald-700 mt-0.5">{formatCurrency(companyPaid)}</div>
                {diff !== null && diff !== 0 && (
                  <div className={`text-[11px] font-semibold ${diffClass}`}>
                    {diff > 0 ? '▲' : '▼'} {formatCurrency(Math.abs(diff))}
                  </div>
                )}
              </div>
            ) : (
              <span className="text-gray-300 text-sm">—</span>
            )}
          </div>
        </div>
      )}
    </TapToEdit>
  )
}

interface CompanySectionProps {
  readonly companies: Company[]
  /** La que va a quedar (la del trabajo, si no se cambió) */
  readonly company: Company
  /** La del trabajo, como está guardado */
  readonly saved: Company | null
  readonly onChange: (company: Company) => void
  readonly onUndo: () => void
}

/**
 * Solo la compañía del trabajo. Pasarlo a otra es a propósito: «Cambiar»,
 * elegir a cuál, y avisa con «Deshacer» hasta salir. Antes salían todas como
 * botones arriba de todo y un toque de más lo pasaba a otra compañía.
 */
function CompanySection({ companies, company, saved, onChange, onUndo }: CompanySectionProps) {
  const [choosing, setChoosing] = useState(false)
  // Sale al abrir la edición, justo donde estaba el dedo: un toque doble (o uno
  // de más) sobre la tarjeta tocada no abre la lista de compañías
  const shownAt = useRef(0)
  useEffect(() => { shownAt.current = Date.now() }, [])
  const startChoosing = () => {
    if (Date.now() - shownAt.current < 1000) return
    setChoosing(true)
  }
  // Las archivadas no se ofrecen, salvo la del propio trabajo
  const others = companies.filter(c => c.id !== company.id && (!c.archived || c.id === saved?.id))
  const moved = saved !== null && saved.id !== company.id
  return (
    <div className={`${CARD} card-tone-slate`}>
      <CardHeader icon={<Building2 className="h-3.5 w-3.5 text-gray-400" />} title="Compañía" editable={false} />
      <div className="flex items-center gap-2.5 px-3 py-2.5">
        <span aria-hidden className="h-3 w-3 flex-shrink-0 rounded-full" style={{ backgroundColor: shownColor(company.color) }} />
        <span className="min-w-0 flex-1 truncate text-[15px] font-semibold text-gray-900">{company.name}</span>
        {others.length > 0 && !choosing && !moved && (
          <button type="button" onClick={startChoosing} className="flex-shrink-0 rounded-lg px-2.5 py-1.5 text-[12px] font-semibold text-gray-500 hover:bg-gray-100 touch-manipulation">
            Cambiar
          </button>
        )}
      </div>
      {moved && (
        <div role="status" className="mx-3 mb-3 flex items-start gap-2 rounded-lg bg-amber-50 px-3 py-2 text-[12px] leading-snug text-amber-900">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 flex-shrink-0" />
          <span className="min-w-0 flex-1">Al salir, este trabajo pasa de <b>{saved.name}</b> a <b>{company.name}</b> y se paga con lo acordado con {company.name}.</span>
          <button type="button" onClick={onUndo} className="flex-shrink-0 font-semibold underline touch-manipulation">Deshacer</button>
        </div>
      )}
      {choosing && (
        <div className="border-t border-gray-100 px-3 pb-3 pt-2.5">
          <p className="text-[12px] leading-snug text-gray-600">¿Este trabajo es de otra compañía? Elige a cuál pasa: se paga con lo acordado con ella.</p>
          <div className="mt-2 grid grid-cols-2 gap-2">
            {others.map(option => (
              <button
                key={option.id}
                type="button"
                onClick={() => { setChoosing(false); onChange(option) }}
                className="flex min-w-0 items-center gap-2 rounded-lg border border-gray-200 bg-white px-2.5 py-2 text-left text-sm font-semibold text-gray-700 hover:bg-gray-50 touch-manipulation"
              >
                <span aria-hidden className="h-2.5 w-2.5 flex-shrink-0 rounded-full" style={{ backgroundColor: shownColor(option.color) }} />
                <span className="min-w-0 truncate">{option.name}</span>
              </button>
            ))}
          </div>
          <button type="button" onClick={() => setChoosing(false)} className="mt-2 w-full rounded-lg py-2 text-[13px] font-semibold text-gray-500 hover:bg-gray-100 touch-manipulation">
            Cancelar
          </button>
        </div>
      )}
    </div>
  )
}

// Compañías con overtime: el monto no se edita, lo calcula el sistema
function OvertimeAmountSection({ calc, company, dateKey }: { readonly calc: number; readonly company: Company; readonly dateKey: string }) {
  const rule = payScopeOf(company, dateKey, '').rule
  const rules = overtimeRulesOf(rule)
  const scope = rule.payType === 'daily_overtime' ? 'del día' : `de la semana (${weekLabel(company.weekStartsOn).toLowerCase()})`
  return (
    <div className="rounded-xl border border-gray-100 bg-gray-50 overflow-hidden">
      <div className="flex items-center gap-2 px-3 py-2 border-b border-gray-100 bg-white">
        <DollarSign className="h-3.5 w-3.5 text-gray-400" />
        <span className="text-xs font-semibold text-gray-600 uppercase tracking-wide">Monto</span>
      </div>
      <div className="px-3 py-2.5">
        <div className="text-sm font-bold text-gray-800">{formatCurrency(calc)}</div>
        {rules && (
          <div className="text-[11px] text-gray-500 mt-0.5">
            Automático: primeras {rules.thresholdHours} h {scope} a ${rules.baseRate}/h y el resto a ${rules.baseRate * rules.multiplier}/h
          </div>
        )}
      </div>
    </div>
  )
}

interface ObsSectionProps {
  readonly entry: ModalEntry
  readonly editing: boolean
  readonly observation: string
  readonly isOpen: boolean
  readonly sheetValue: string
  readonly noteRef: React.RefObject<HTMLTextAreaElement | null>
  /** Lo acordado con la compañía: el driving time de la nota se suma al pago */
  readonly guide: PayGuide | null
  readonly onTrigger: () => void
  readonly onSheetValueChange: (v: string) => void
  readonly onCommit: () => void
  /** Tocar la tarjeta (al verla) abre la edición con la nota */
  readonly onEdit: () => void
}

function ObsSection({ entry, editing, observation, isOpen, sheetValue, noteRef, guide, onTrigger, onSheetValueChange, onCommit, onEdit }: ObsSectionProps) {
  return (
    <TapToEdit onEdit={editing ? undefined : onEdit} label="Editar la nota" className={`${CARD} card-tone-amber`}>
      <CardHeader icon={<FileText className="h-3.5 w-3.5 text-gray-400" />} title="Nota" editable={!editing} />
      {editing ? (
        <div className="p-3">
          <button type="button" onClick={onTrigger} className="w-full min-h-[52px] px-3 py-2 text-left text-sm bg-white border border-gray-200 rounded-lg text-gray-700 touch-manipulation">
            {observation ? <span className="line-clamp-3">{observation}</span> : <span className="text-gray-400 italic">Toca para agregar nota...</span>}
          </button>
          <DriveNoteHint note={observation} guide={guide} className="mt-2" />
          {isOpen && (
            <dialog open className="fixed inset-0 z-[60] flex flex-col justify-end w-full h-full max-w-none max-h-none m-0 p-0 bg-transparent border-0" aria-label="Editor de nota">
              <button type="button" aria-label="Cerrar nota" className="absolute inset-0 bg-black/40 cursor-default" onClick={onCommit} />
              <div className="relative bg-white rounded-t-2xl shadow-2xl flex flex-col">
                <div className="flex justify-center pt-3 pb-1"><div className="w-10 h-1 bg-gray-300 rounded-full" /></div>
                <div className="flex items-center justify-between px-4 py-2 border-b border-gray-100">
                  <span className="text-[15px] font-semibold text-gray-900">Nota del trabajo</span>
                  <button type="button" onClick={onCommit} className="px-4 py-2 font-semibold text-sm bg-gray-900 text-white rounded-lg">Listo</button>
                </div>
                <textarea ref={noteRef} value={sheetValue} onChange={e => onSheetValueChange(e.target.value)} placeholder={guide ? DRIVE_NOTE_EXAMPLE : 'Escribe tu nota aquí...'} className="flex-1 w-full px-4 py-3 text-base text-gray-900 placeholder-gray-300 resize-none focus:outline-none" style={{ minHeight: '180px', fontSize: '16px' }} />
                <DriveNoteHint note={sheetValue} guide={guide} className="px-4 pb-3" />
                <div className="flex items-center justify-between px-4 py-3 border-t border-gray-100 bg-gray-50">
                  <span className="text-xs text-gray-400">{sheetValue.length} caracteres</span>
                  {sheetValue && <button type="button" onClick={() => onSheetValueChange('')} className="text-xs text-red-500">Borrar nota</button>}
                </div>
              </div>
            </dialog>
          )}
        </div>
      ) : (
        <div className="px-3 py-2.5">
          {entry.observation ? <p className="text-sm text-gray-700 whitespace-pre-wrap">{entry.observation}</p> : <p className="text-xs text-gray-400 italic">Sin nota</p>}
        </div>
      )}
    </TapToEdit>
  )
}

interface DetailActionsProps {
  readonly deleting: boolean
  readonly confirmDelete: boolean
  readonly onEdit: () => void
  readonly onDeleteRequest: () => void
  readonly onDeleteConfirm: () => void
  readonly onDeleteCancel: () => void
}

function DetailActions({ deleting, confirmDelete, onEdit, onDeleteRequest, onDeleteConfirm, onDeleteCancel }: DetailActionsProps) {
  return (
    <div className="flex items-center gap-2 pt-1">
      <button type="button" onClick={onEdit} className="flex-1 flex items-center justify-center gap-1.5 py-3 bg-gray-900 text-white text-sm font-bold rounded-xl hover:bg-gray-700 active:scale-95 transition-all">
        <Pencil className="h-4 w-4" />
        Editar
      </button>
      {confirmDelete ? (
        <div className="flex items-center gap-1">
          <button type="button" onClick={onDeleteConfirm} disabled={deleting} className="py-3 px-3 bg-red-500 text-white text-xs font-bold rounded-xl hover:bg-red-600 transition-all">
            {deleting ? '...' : 'Confirmar'}
          </button>
          <button type="button" onClick={onDeleteCancel} className="py-3 px-3 bg-gray-100 text-gray-600 text-xs rounded-xl">No</button>
        </div>
      ) : (
        <button type="button" onClick={onDeleteRequest} className="py-3 px-4 bg-red-50 text-red-500 text-sm font-semibold rounded-xl hover:bg-red-100 transition-all">
          <Trash2 className="h-4 w-4" />
        </button>
      )}
    </div>
  )
}

// ── Guardar al salir de la edición ──────────────────────────────────────────

/** Lo que se edita de una entrada; con esto se arma lo que se manda */
interface EntryDraft {
  readonly date: string
  readonly start: string
  readonly end: string
  readonly companyId: string | null
  /** La compañía con la que empezó la edición: pasarlo a otra va a propósito («Cambiar») */
  readonly companyWas: string | null
  readonly jobNumber: string
  readonly vehicle: string
  readonly serviceType: string
  readonly paidAmount: string
  /** Lo de las horas trabajadas (sin la garantía, el driving time ni la propina de la compañía) */
  readonly baseAmount: string
  readonly driveHours: string
  readonly drivePay: string
  readonly gratuity: string
  /** Para llegar a las horas garantizadas: sale de las horas, no se escribe */
  readonly guaranteePay: number
  /** La propina en cash era la de la compañía: deja de contar como cash */
  readonly tipMoved: boolean
  readonly observation: string
  readonly trip: TripValues
  /** Lo pagado con lo que empezó la edición: si no se cambió, no se manda (se queda lo guardado) */
  readonly paidWas: string
  /** La compañía anota lo pagado en cada trabajo */
  readonly sendPaid: boolean
  /** Sin overtime el monto es el de la pantalla; con overtime lo calcula el servidor */
  readonly sendAmount: boolean
  /** La compañía paga con desglose: driving time y propina aparte de las horas */
  readonly sendExtras: boolean
  readonly sendTrip: boolean
}

const ENTRY_CHANGE_FIELDS: readonly ChangeField<EntryDraft>[] = [
  ['companyId', 'compañía'],
  ['date', 'fecha'],
  [['start', 'end'], 'horario'],
  ['jobNumber', 'número de trabajo'],
  ['vehicle', 'vehículo'],
  ['serviceType', 'servicio'],
  ['baseAmount', 'monto'],
  [['driveHours', 'drivePay'], 'driving time'],
  ['guaranteePay', 'garantía de horas'],
  ['gratuity', 'propina de la compañía'],
  ['tipMoved', 'propina en cash'],
  ['paidAmount', 'pagado'],
  ['trip', 'ruta'],
  ['observation', 'nota'],
]

const TIMES_INVALID = 'Revisa la fecha y las horas'

/** "2026-12-21T00:00:00.000Z" → "2026-12-21" */
function dayOf(date: string | Date): string {
  return (typeof date === 'string' ? date : new Date(date).toISOString()).split('T')[0]
}

/** "09:05", en hora de Florida */
function clockOf(time: string): string {
  const c = getFloridaDateComponents(new Date(time))
  return `${String(c.hour).padStart(2, '0')}:${String(c.minute).padStart(2, '0')}`
}

/** Lo que se edita de un trabajo (menos las partes del pago), como está guardado */
function editValuesOf(entry: ModalEntry, companies: readonly Company[], sheet: SheetPay | null) {
  return {
    date: dayOf(entry.date),
    start: clockOf(entry.startTime),
    end: entry.endTime ? clockOf(entry.endTime) : '',
    jobNumber: entry.jobNumber ?? '',
    // Sin vehículo, desde la revisión del reporte vale el de la hoja (es el que se guarda al guardar la revisión)
    vehicle: entry.vehicle ?? (sheet && companyOfEntry(entry.companyId, [...companies])?.trackVehicle ? vehicleFromReport(sheet.vehicle) ?? '' : ''),
    serviceType: entry.serviceType ?? '',
    // Lo que pagó la compañía (en trabajos viejos puede estar solo en companyPaid)
    paidAmount: (entry.paidAmount ?? entry.companyPaid)?.toString() ?? '',
    observation: entry.observation ?? '',
    trip: tripValuesOf(entry),
  }
}

/** 2 → "2", 0 o nada → "" (la casilla se ve vacía) */
function amountField(value: number | null | undefined): string {
  return value ? String(value) : ''
}

/** Las partes del pago como se ven en sus casillas */
function payFields(extras: PayExtraParts, total: number) {
  return {
    baseAmount: (total - extrasPay(extras)).toFixed(2),
    driveHours: amountField(extras.driveHours),
    drivePay: amountField(extras.drivePay),
    gratuity: amountField(extras.gratuity),
  }
}

/** Para comparar lo escrito con lo guardado: los montos, sin importar cómo se escribieron */
function comparable(d: EntryDraft, baseAmount: string): EntryDraft {
  return {
    ...d,
    baseAmount: money(baseAmount),
    paidAmount: money(d.paidAmount),
    driveHours: typed(d.driveHours).toFixed(2),
    drivePay: typed(d.drivePay).toFixed(2),
    gratuity: typed(d.gratuity).toFixed(2),
    guaranteePay: round2(d.guaranteePay),
  }
}

/** "120" y "120.00" son lo mismo */
function money(value: string): string {
  const n = Number.parseFloat(value)
  return Number.isFinite(n) ? n.toFixed(2) : ''
}

/** Lo escrito en una casilla de dinero u horas; vacío o a medio escribir = 0 */
function typed(value: string): number {
  const n = Number.parseFloat(value.replace(',', '.'))
  return Number.isFinite(n) ? n : 0
}

/** El total del trabajo: las horas y su garantía, más el driving time y la propina de la compañía */
function totalOf(d: Pick<EntryDraft, 'baseAmount' | 'drivePay' | 'gratuity' | 'guaranteePay'>): number {
  return round2(typed(d.baseAmount) + d.guaranteePay + typed(d.drivePay) + typed(d.gratuity))
}

/** Lo que se manda al guardar; null si las horas no sirven */
function entryEditBody(d: EntryDraft, trip: TripValues): Record<string, unknown> | null {
  const times = buildFloridaTimes(d.date, d.start, d.end)
  if (!times) return null
  return {
    jobNumber: d.jobNumber || null,
    vehicle: d.vehicle || null,
    serviceType: d.serviceType || null,
    observation: d.observation || null,
    // La compañía solo va si se cambió con «Cambiar», y con `moveCompany`: sin eso el servidor
    // no lo pasa a otra (una ventana de antes lo podía mandar con un toque de más)
    ...(d.companyId && d.companyId !== d.companyWas ? { companyId: d.companyId, moveCompany: true } : {}),
    // Solo si se cambió: si no, lo que pagaron y la revisión del reporte se quedan como están
    ...(d.sendPaid && money(d.paidAmount) !== money(d.paidWas) ? { paidAmount: d.paidAmount ? Number.parseFloat(d.paidAmount) : null, paidEdited: true } : {}),
    calculatedAmount: d.sendAmount && d.baseAmount ? totalOf(d) : undefined,
    ...(d.sendExtras ? { driveHours: typed(d.driveHours), drivePay: typed(d.drivePay), gratuity: typed(d.gratuity), guaranteePay: d.guaranteePay } : {}),
    ...(d.tipMoved ? { tip: 0 } : {}),
    ...(d.sendTrip ? tripPayload(trip) : {}),
    startTime: times.start.toISOString(),
    endTime: times.end.toISOString(),
  }
}

/** Salir de la edición: la guarda si cambió y avisa con `done` (el aviso, o null si no hubo nada que guardar) */
export type EntryEditExit = (done: (message: string | null) => void) => void

// ── Detail Tab ────────────────────────────────────────────────────────────────

interface DetailTabProps {
  readonly entry: ModalEntry
  readonly companies: Company[]
  readonly hourlyRate: number
  readonly startInEditMode?: boolean
  readonly fromReport: boolean
  readonly sheet: SheetPay | null
  readonly onUpdate: () => void
  /** Vuelve a leer la entrada guardada (y actualiza las listas) */
  readonly onRefresh: () => Promise<void>
  readonly onClose: () => void
  /** Con la edición abierta, cómo salir de ella guardando; null sin editar */
  readonly onEditExit: (exit: EntryEditExit | null) => void
}

function DetailTab({ entry, companies, hourlyRate: fallbackRate, startInEditMode = false, fromReport, sheet, onUpdate, onRefresh, onClose, onEditExit }: DetailTabProps) {
  // edit mode
  const [editing, setEditing] = useState(startInEditMode)
  // Con lo que empezó la edición: se toma otra vez de lo guardado al empezar a editar
  const [opened, setOpened] = useState(() => editValuesOf(entry, companies, sheet))
  const [jobNumber, setJobNumber] = useState(opened.jobNumber)
  const [vehicle, setVehicle] = useState(opened.vehicle)
  const [serviceType, setServiceType] = useState(opened.serviceType)
  const [paidAmount, setPaidAmount] = useState(opened.paidAmount)
  const [observation, setObservation] = useState(opened.observation)
  const [trip, setTrip] = useState(opened.trip)
  const entryCompany = companyOfEntry(entry.companyId, companies)
  const [selectedCompanyId, setSelectedCompanyId] = useState<string | null>(null)
  const company = companies.find(c => c.id === selectedCompanyId) ?? entryCompany
  const [editDate, setEditDate] = useState(opened.date)
  // Tarifa vigente de la compañía en el día del trabajo (la de su vehículo, si tiene una) y si paga overtime
  const rateOn = (target: Company | null | undefined, date: string, car: string) => (target ? rateFor(target, date, car || null) : fallbackRate)
  const hourlyRate = rateOn(company, editDate, vehicle)
  const entryRate = rateOn(entryCompany, dayOf(entry.date), entry.vehicle ?? '')
  const hasOvertime = company ? payScopeOf(company, editDate, entry.id).kind !== 'entry' : false
  const tracksJobDetails = company ? company.trackJobNumber || company.trackVehicle || company.trackServiceType : false
  // La ruta se muestra si la compañía la pide o si el trabajo ya tiene algo guardado
  const showTrip = Boolean(company?.trackTrip) || hasTripData(entry)
  const calc = entryTotal(entry, entryRate)
  // Las partes del pago: lo de las horas, el driving time y la propina de la
  // compañía. La edición se abre con lo que falta de lo acordado (o de la hoja del
  // reporte) ya puesto; lo guardado es con lo que se compara para saber qué cambió.
  const filled = filledPay(entry, entryCompany, sheet)
  const missing = missingPay(entry, filled.extras)
  const stored = payFields(extrasOf(entry), calc)
  const [opening] = useState(() => payFields(filled.extras, filled.total))
  const [baseAmount, setBaseAmount] = useState(opening.baseAmount)
  const [driveHours, setDriveHours] = useState(opening.driveHours)
  const [drivePay, setDrivePay] = useState(opening.drivePay)
  const [gratuity, setGratuity] = useState(opening.gratuity)
  /** Si la propina en cash es la que paga la compañía (null: sin contestar) */
  const [sameTip, setSameTip] = useState<boolean | null>(sheet?.sameTip ?? null)
  const showDetail = Boolean(company?.trackPayDetail) || hasPayDetail(entry) || typed(drivePay) > 0 || typed(gratuity) > 0
  const [editStart, setEditStart] = useState(opened.start)
  const [editEnd, setEditEnd] = useState(opened.end)
  const [deleting, setDeleting] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  /** Llenando el pago con la foto del reporte */
  const [reportOpen, setReportOpen] = useState(false)
  const canFill = !fromReport && Boolean(entry.endTime) && Boolean(company?.trackPayDetail) && Boolean(company?.trackCompanyPaid)
  /** Sin cotejar: las hojas del reporte guardadas con él (si perdió lo que pagaron, se lee otra vez sin otra foto) */
  const [savedSheets, setSavedSheets] = useState<string[] | null>(null)
  useEffect(() => {
    if (!canFill || entry.reconciledAt) return
    let active = true
    void jobSheetIds(entry.id).then(ids => { if (active) setSavedSheets(ids) })
    return () => { active = false }
  }, [canFill, entry.id, entry.reconciledAt])
  /** La revisión guardada de cuando se cotejó: su hoja y lo tuyo frente a lo que pagaron */
  const [savedOpen, setSavedOpen] = useState(false)
  const [noteSheetOpen, setNoteSheetOpen] = useState(false)
  const [noteSheetValue, setNoteSheetValue] = useState('')
  const noteRef = useRef<HTMLTextAreaElement>(null)

  // ¿El usuario editó el monto manualmente? Si no, se recalcula al cambiar las horas.
  const [amountTouched, setAmountTouched] = useState(false)
  // Tiempos originales (al montar) para detectar si realmente cambiaron las horas.
  const initialTimes = useRef({ date: editDate, start: editStart, end: editEnd })

  useEffect(() => {
    if (noteSheetOpen && noteRef.current) noteRef.current.focus()
  }, [noteSheetOpen])

  // Campo que recibe el cursor al abrir la edición tocando una tarjeta
  const editFocusRef = useRef<string | null>(null)
  useEffect(() => {
    const id = editFocusRef.current
    if (!editing || !id) return
    editFocusRef.current = null
    const field = document.getElementById(id)
    field?.scrollIntoView({ block: 'center' })
    // La fecha abre su selector: solo se lleva a la vista
    if (field && !(field instanceof HTMLInputElement && field.type === 'date')) field.focus({ preventScroll: true })
  }, [editing])

  // Recalcular el monto "Calculado" automáticamente cuando cambian las horas/fecha,
  // salvo que el usuario lo haya editado a mano. Esto mantiene el valor total,
  // el Historial de Semanas y el Resumen Semanal consistentes con las nuevas horas.
  useEffect(() => {
    if (!editing || amountTouched) return
    const t = initialTimes.current
    const timesChanged = editDate !== t.date || editStart !== t.start || editEnd !== t.end
    if (!timesChanged) return
    const dur = computeDurationSeconds(editDate, editStart, editEnd)
    if (dur && dur > 0) {
      // Se paga sin el break del turno
      const paid = Math.max(0, dur - (entry.breakSeconds ?? 0))
      setBaseAmount(((paid / 3600) * hourlyRate).toFixed(2))
    }
  }, [editing, amountTouched, editDate, editStart, editEnd, hourlyRate, entry.breakSeconds])

  const handleAmountChange = (v: string) => {
    setAmountTouched(true)
    setBaseAmount(v)
  }

  // Lo acordado con la compañía (propina del vehículo y driving time de la nota)
  // sigue a lo que se edita; lo escrito a mano y lo ya cotejado no se toca
  const rawSeconds = computeDurationSeconds(editDate, editStart, editEnd)
  const paidSeconds = rawSeconds === null ? entry.duration ?? 0 : Math.max(0, rawSeconds - (entry.breakSeconds ?? 0))
  const followsHours = hasOvertime || isRateAmount(typed(baseAmount), paidSeconds, hourlyRate)
  const followsGuide = !entry.reconciledAt && followsHours
  const agreed = guideOf(company, editDate, vehicle || null)
  const guide = followsGuide ? agreed : null
  // Las horas garantizadas salen siempre de las horas; un monto escrito a mano ya es el total
  const minHours = followsHours ? agreed?.minHours ?? null : null
  const guaranteePay = guaranteeFor(paidSeconds, hourlyRate, minHours)
  // La propina en cash del mismo monto que la de la compañía puede ser la misma
  const cashTip = cashTipToAsk(entry, vehicle || null, company ?? null, sheet)
  const tipMoved = cashTip !== null && sameTip === true
  const answerTip = (same: boolean) => {
    setSameTip(same)
    if (cashTip !== null) setGratuity(amountField(sheet ? sheetGratuity(sheet) : cashTip))
  }
  const updateGuide = (next: { company?: Company; date?: string; vehicle?: string; note?: string }) => {
    if (!followsGuide) return
    const current = { driveHours: typed(driveHours), drivePay: typed(drivePay), gratuity: typed(gratuity), guaranteePay }
    const parts = followGuide(
      current,
      guideExtras(guide, { vehicle, note: observation, seconds: paidSeconds }),
      guideExtras(guideOf(next.company ?? company, next.date ?? editDate, (next.vehicle ?? vehicle) || null), { vehicle: next.vehicle ?? vehicle, note: next.note ?? observation, seconds: paidSeconds }),
    )
    if (parts.driveHours !== current.driveHours || parts.drivePay !== current.drivePay) {
      setDriveHours(amountField(parts.driveHours))
      setDrivePay(amountField(parts.drivePay))
    }
    // Igual a la de cash: primero hay que decir si es la misma
    const asks = sameTip === null && Math.abs((entry.tip ?? 0) - parts.gratuity) < SAME_MONEY
    if (parts.gratuity !== current.gratuity && !asks) setGratuity(amountField(parts.gratuity))
  }
  const handleVehicleChange = (next: string) => {
    setVehicle(next)
    updateGuide({ vehicle: next })
    // Otro vehículo con otra hora: el monto que seguía la tarifa pasa a la suya (el escrito a mano se queda)
    const nextRate = rateOn(company, editDate, next)
    if (!hasOvertime && !amountTouched && nextRate !== hourlyRate && isRateAmount(typed(baseAmount), paidSeconds, hourlyRate)) {
      setBaseAmount(((paidSeconds / 3600) * nextRate).toFixed(2))
    }
  }
  const handleDateChange = (next: string) => { setEditDate(next); if (next) updateGuide({ date: next }) }

  /** Las partes del pago antes de pasar el trabajo a otra compañía: «Deshacer» las deja como estaban */
  const [beforeMove, setBeforeMove] = useState<{ baseAmount: string; driveHours: string; drivePay: string; gratuity: string } | null>(null)
  const handleCompanyChange = (next: Company) => {
    if (next.id === company?.id) return
    if (!beforeMove) setBeforeMove({ baseAmount, driveHours, drivePay, gratuity })
    setSelectedCompanyId(next.id)
    updateGuide({ company: next })
    // Al pasar a una compañía por hora se usa su tarifa (salvo monto editado a mano)
    if (payScopeOf(next, editDate, entry.id).kind === 'entry' && !amountTouched) {
      const raw = computeDurationSeconds(editDate, editStart, editEnd)
      const dur = raw === null ? entry.duration ?? 0 : Math.max(0, raw - (entry.breakSeconds ?? 0))
      setBaseAmount(((dur / 3600) * rateOn(next, editDate, vehicle)).toFixed(2))
    }
  }

  /** Vuelve a la compañía del trabajo, con el pago como estaba (si cambiaron las horas, se recalcula con su tarifa) */
  const undoCompanyChange = () => {
    setSelectedCompanyId(null)
    if (beforeMove) {
      setBaseAmount(beforeMove.baseAmount)
      setDriveHours(beforeMove.driveHours)
      setDrivePay(beforeMove.drivePay)
      setGratuity(beforeMove.gratuity)
    }
    setBeforeMove(null)
  }

  // Sin botón Guardar: al salir de la edición (X, fuera de la ventana u otra
  // pestaña) se guarda lo que cambió y se avisa qué; si no se puede, se queda.
  const draft: EntryDraft = {
    date: editDate, start: editStart, end: editEnd, companyId: company?.id ?? null, companyWas: entryCompany?.id ?? null,
    jobNumber, vehicle, serviceType, paidAmount, baseAmount, driveHours, drivePay, gratuity, guaranteePay, tipMoved, observation, trip,
    paidWas: opened.paidAmount,
    sendPaid: Boolean(company?.trackCompanyPaid) && !sheet, sendAmount: !hasOvertime, sendExtras: showDetail, sendTrip: showTrip,
  }
  // Lo que había al empezar a editar; las partes del pago, como están guardadas
  const initialDraft: EntryDraft = {
    ...draft,
    date: opened.date, start: opened.start, end: opened.end, companyId: entryCompany?.id ?? null,
    jobNumber: opened.jobNumber, vehicle: opened.vehicle, serviceType: opened.serviceType, paidAmount: opened.paidAmount, observation: opened.observation, trip: opened.trip,
    ...stored, guaranteePay: entry.guaranteePay ?? 0, tipMoved: false,
  }
  // El monto recalculado por las horas o la compañía va con esas partes; "monto" es el escrito a mano
  const amountShown = amountTouched && !hasOvertime ? baseAmount : initialDraft.baseAmount
  const changes = editing
    ? changedParts(
        comparable(initialDraft, initialDraft.baseAmount),
        comparable(draft, amountShown),
        ENTRY_CHANGE_FIELDS,
      )
    : []
  const blocked = buildFloridaTimes(editDate, editStart, editEnd) ? null : TIMES_INVALID

  const editExit = useSaveOnExit<EntryDraft, string>({
    save: async (d, parts) => {
      // Hay recogida y destino pero faltan millas y tiempo: se calculan antes de guardar
      // (pasando por las paradas extra si vino de un correo)
      const tripToSave = d.sendTrip ? await withRouteEstimate(d.trip, { kind: 'hourly', id: entry.id }) : d.trip
      const body = entryEditBody(d, tripToSave)
      if (!body) throw new Error(TIMES_INVALID)
      let data: { success?: boolean; error?: string }
      try {
        const res = await fetch(`/api/entries?id=${entry.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        })
        data = await res.json()
      } catch {
        throw new Error('Error de conexión. Intenta de nuevo.')
      }
      if (!data.success) throw new Error(data.error || 'No se pudo guardar. Intenta de nuevo.')
      await onRefresh()
      return savedMessage(parts)
    },
    // La app se va a segundo plano: se manda como está (sin calcular la ruta)
    onHide: d => {
      const body = entryEditBody(d, d.trip)
      if (!body) return
      fetch(`/api/entries?id=${entry.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        keepalive: true,
      }).catch(() => { /* al volver se guarda al salir */ })
    },
  })
  usePublishExit(editExit.exitRef, { changes, blocked, draft })

  // Lo que pidió salir (cerrar, volver al detalle, otra pestaña), para "Salir sin guardar"
  const pendingExitRef = useRef<((message: string | null) => void) | null>(null)
  const leaveEdit: EntryEditExit = done => {
    pendingExitRef.current = done
    void editExit.leave(message => done(message))
  }
  const discardEdit = () => {
    const done = pendingExitRef.current
    editExit.discard(() => done?.(null))
  }
  useEffect(() => {
    onEditExit(editing ? leaveEdit : null)
    return () => onEditExit(null)
  })

  const handleDelete = async () => {
    setDeleting(true)
    try {
      await fetch(`/api/entries?id=${entry.id}`, { method: 'DELETE' })
      onUpdate()
      onClose()
    } finally {
      setDeleting(false)
    }
  }

  const openNote = (current = observation) => { setNoteSheetValue(current); setNoteSheetOpen(true) }
  const commitNote = () => { setObservation(noteSheetValue); updateGuide({ note: noteSheetValue }); setNoteSheetOpen(false) }
  /**
   * Abre la edición; con `fieldId`, con el cursor en ese campo. Mientras se veía
   * pudo cambiar (el reporte de pago llenó lo pagado y el vehículo, el break, un
   * dato corregido): se edita lo último guardado, nunca lo de cuando se abrió la
   * ventana (al guardar se borraría lo que pagaron).
   */
  const startEdit = (fieldId?: string) => {
    const latest = editValuesOf(entry, companies, sheet)
    setOpened(latest)
    setJobNumber(latest.jobNumber)
    setVehicle(latest.vehicle)
    setServiceType(latest.serviceType)
    setPaidAmount(latest.paidAmount)
    setObservation(latest.observation)
    setTrip(latest.trip)
    setEditDate(latest.date)
    setEditStart(latest.start)
    setEditEnd(latest.end)
    setSelectedCompanyId(null)
    initialTimes.current = { date: latest.date, start: latest.start, end: latest.end }
    setAmountTouched(false)
    const pay = payFields(filled.extras, filled.total)
    setBaseAmount(pay.baseAmount)
    setDriveHours(pay.driveHours)
    setDrivePay(pay.drivePay)
    setGratuity(pay.gratuity)
    editFocusRef.current = fieldId ?? null
    setEditing(true)
    return latest
  }

  const sheetValues = sheet ? sheetAmounts(sheet) : null
  // Cotejado con lo que pagaron de cada parte: su revisión se puede ver otra vez sin leer la hoja
  const savedReview = Boolean(entry.reconciledAt) && readPaidParts(entry.paidLines) !== null
  // La compañía paga con un reporte por número de trabajo: el correo del trabajo es el que pide revisar su pago
  const reviewCompany = entry.endTime && entryCompany?.trackJobNumber && entryCompany.trackCompanyPaid ? entryCompany : null

  return (
    <div className="space-y-4">
      {editing && company && companies.length > 1 && <CompanySection companies={companies} company={company} saved={entryCompany} onChange={handleCompanyChange} onUndo={undoCompanyChange} />}
      <TimeSection entry={entry} editing={editing} editDate={editDate} editStart={editStart} editEnd={editEnd} onDateChange={handleDateChange} onStartChange={setEditStart} onEndChange={setEditEnd} onEdit={() => startEdit('edit-date')} />
      <BreakSection entry={entry} company={company ?? null} editing={editing} onUpdate={onUpdate} />
      {company && tracksJobDetails && (
        <JobSection
          entry={entry} company={company} editing={editing} jobNumber={jobNumber} vehicle={vehicle} serviceType={serviceType}
          onJobChange={setJobNumber} onVehicleChange={handleVehicleChange} onServiceChange={setServiceType}
          onEdit={() => startEdit(company.trackJobNumber ? 'edit-job' : undefined)}
        />
      )}
      {showTrip && <TripSection entry={entry} editing={editing} values={trip} onChange={setTrip} onRefresh={onUpdate} />}
      {company && hasOvertime && <OvertimeAmountSection calc={calc} company={company} dateKey={editDate} />}
      {showDetail ? (
        <PayDetailSection
          entry={sheetValues ? { ...entry, ...filled.extras, calculatedAmount: filled.total, companyPaid: sheetValues.total, paidLines: sheetValues.complete ? sheetValues.parts : null } : entry}
          rate={hourlyRate}
          showPaid={company?.trackCompanyPaid ?? true}
          missing={sheet ? null : missing}
          sheet={sheet}
          cashTip={cashTip}
          onEdit={() => startEdit('edit-drive-hours')}
        >
          {editing && (
            <PayDetailFields
              rate={hourlyRate}
              seconds={paidSeconds}
              autoBase={hasOvertime ? round2(calc - extrasPay(entry)) : null}
              followsRate={isRateAmount(typed(baseAmount), paidSeconds, hourlyRate)}
              values={{ baseAmount, driveHours, drivePay, gratuity }}
              guarantee={minHours !== null && guaranteePay > 0 ? { minHours, amount: guaranteePay } : null}
              total={totalOf(hasOvertime ? { ...draft, baseAmount: stored.baseAmount } : draft)}
              sheet={sheetValues}
              tipQuestion={cashTip !== null && <CashTipQuestion amount={cashTip} payer={sheet ? 'sheet' : 'company'} answer={sameTip} onAnswer={answerTip} />}
              tipPending={cashTip !== null && sameTip === null}
              paid={company?.trackCompanyPaid === false ? null : paidAmount}
              onBaseChange={handleAmountChange}
              onDriveChange={(hours, pay) => { setDriveHours(hours); setDrivePay(pay) }}
              onGratuityChange={setGratuity}
              onPaidChange={setPaidAmount}
            />
          )}
        </PayDetailSection>
      ) : !hasOvertime && (
        <AmountSection entry={entry} showPaid={company?.trackCompanyPaid ?? true} calc={calc} editing={editing} customAmount={baseAmount} paidAmount={paidAmount} onAmountChange={handleAmountChange} onPaidChange={setPaidAmount} onEdit={() => startEdit('edit-calc')} />
      )}
      {!editing && canFill && (
        <ReportFillButton jobId={entry.id} filled={Boolean(entry.reconciledAt)} saved={savedReview} savedSheets={!entry.reconciledAt && (savedSheets?.length ?? 0) > 0} onClick={reading => (savedReview && !reading ? setSavedOpen(true) : setReportOpen(true))} />
      )}
      {savedOpen && company && (
        <SavedReviewSheet
          job={{ id: entry.id, jobNumber: entry.jobNumber ?? null, date: entry.date }}
          companyId={company.id}
          companyName={company.name}
          onReadAgain={() => { setSavedOpen(false); setReportOpen(true) }}
          onSent={onUpdate}
          onClose={() => setSavedOpen(false)}
        />
      )}
      {reportOpen && company && (
        <PayrollReportSheet
          companyId={company.id}
          companyName={company.name}
          focus={{ id: entry.id, jobNumber: entry.jobNumber ?? null }}
          savedPhotos={entry.reconciledAt ? undefined : savedSheets ?? undefined}
          stacked
          onClose={() => setReportOpen(false)}
          onApplied={onUpdate}
        />
      )}
      {!editing && entry.endTime && <EntryTipCard entryId={entry.id} tip={entry.tip ?? 0} onSaved={onUpdate} />}
      {/* El pasajero del correo del trabajo (los turnos sin correo no tienen): cómo fue y lo que dijeron los choferes */}
      {!editing && <PassengerRatingCard key={`${entry.id}:${entry.endTime ? 'closed' : 'open'}`} kind="hourly" id={entry.id} closed={Boolean(entry.endTime)} hideUnnamed />}
      {!editing && entry.duration !== null && entry.companyId && (
        <JobFuelCard kind="hourly" jobId={entry.id} version={`${entry.calculatedAmount ?? ''}-${entry.tip ?? 0}-${entry.duration}`} />
      )}
      <ObsSection
        entry={entry} editing={editing} observation={observation} isOpen={noteSheetOpen} sheetValue={noteSheetValue} noteRef={noteRef} guide={guide}
        onTrigger={() => openNote()} onSheetValueChange={setNoteSheetValue} onCommit={commitNote}
        onEdit={() => openNote(startEdit().observation)}
      />
      {editing ? (
        // Pegada abajo: el motivo de "No se guardó" se ve aunque estés arriba
        <div className="sticky bottom-0 -mx-4 -mb-4 border-t border-gray-100 bg-white px-4 pb-4 pt-2">
          <AutoSaveBar
            changes={changes}
            saving={editExit.saving}
            blocked={blocked}
            problem={editExit.problem}
            onDiscard={discardEdit}
            onKeepEditing={editExit.dismiss}
          />
        </div>
      ) : (
        <>
          {reviewCompany ? (
            <div className="space-y-1">
              <ReviewEmailButton companyId={reviewCompany.id} companyName={reviewCompany.name} jobId={entry.id} onSent={onUpdate} />
              <SendJobsButton kind="hourly" jobId={entry.id} onSent={onUpdate} compact />
            </div>
          ) : (
            <SendJobsButton kind="hourly" jobId={entry.id} emailedAt={entry.emailedAt} emailedTo={entry.emailedTo} onSent={onUpdate} />
          )}
          <DetailActions
            deleting={deleting}
            confirmDelete={confirmDelete}
            onEdit={() => startEdit()}
            onDeleteRequest={() => setConfirmDelete(true)}
            onDeleteConfirm={handleDelete}
            onDeleteCancel={() => setConfirmDelete(false)}
          />
        </>
      )}
    </div>
  )
}

// ── Corrections Tab ───────────────────────────────────────────────────────────

interface CorrectionsTabProps {
  readonly entry: ModalEntry
  readonly onUpdate: () => void
}

type CorrectionStep = 'idle' | 'marking' | 'resolving'

function CorrectionsTab({ entry, onUpdate }: CorrectionsTabProps) {
  const isPending = !!(entry.correctionPending && !entry.correctionResolved)
  const isResolved = !!entry.correctionResolved
  const hasCorrectionNote = !!entry.correctionNote
  const hasResolvedNote = !!entry.correctionResolvedNote

  const pendingParsed = parseTimestampFromNote(entry.correctionNote)
  const resolvedParsed = parseTimestampFromNote(entry.correctionResolvedNote)

  const [step, setStep] = useState<CorrectionStep>('idle')
  const [note, setNote] = useState('')
  const [saving, setSaving] = useState(false)

  const saveCorrection = async (
    pending: boolean,
    corrNote: string | null,
    resolved: boolean,
    resNote: string | null
  ) => {
    setSaving(true)
    try {
      await fetch('/api/entries/correction', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          entryId: entry.id,
          correctionPending: pending,
          correctionNote: corrNote,
          correctionResolved: resolved,
          correctionResolvedNote: resNote,
        }),
      })
      setStep('idle')
      setNote('')
      onUpdate()
    } finally {
      setSaving(false)
    }
  }

  const handleMarkPending = async () => {
    await saveCorrection(true, correctionNote(note), false, null)
  }

  const handleMarkResolved = async () => {
    await saveCorrection(false, entry.correctionNote ?? null, true, correctionNote(note))
  }

  const handleUndo = async () => {
    await saveCorrection(false, null, false, null)
  }

  return (
    <div className="space-y-4">
      {/* ── Current status ── */}
      <div className="rounded-xl border border-gray-100 bg-gray-50 overflow-hidden">
        <div className="flex items-center gap-2 px-3 py-2 border-b border-gray-100 bg-white">
          <History className="h-3.5 w-3.5 text-gray-400" />
          <span className="text-xs font-semibold text-gray-600 uppercase tracking-wide">Estado actual</span>
        </div>
        <div className="px-3 py-3">
          {!isPending && !isResolved && (
            <div className="flex items-center gap-2">
              <div className="w-2 h-2 rounded-full bg-gray-300 flex-shrink-0" />
              <span className="text-sm text-gray-500">Sin correcciones pendientes</span>
            </div>
          )}
          {isPending && (
            <div className="flex items-center gap-2">
              <div className="w-2 h-2 rounded-full bg-orange-500 flex-shrink-0 animate-pulse" />
              <span className="text-sm font-semibold text-orange-700">Corrección pendiente</span>
            </div>
          )}
          {isResolved && (
            <div className="flex items-center gap-2">
              <div className="w-2 h-2 rounded-full bg-blue-500 flex-shrink-0" />
              <span className="text-sm font-semibold text-blue-700">Corregido</span>
            </div>
          )}
        </div>
      </div>

      {/* ── Timeline ── */}
      {(hasCorrectionNote || hasResolvedNote) && (
        <div className="rounded-xl border border-gray-100 bg-gray-50 overflow-hidden">
          <div className="flex items-center gap-2 px-3 py-2 border-b border-gray-100 bg-white">
            <History className="h-3.5 w-3.5 text-gray-400" />
            <span className="text-xs font-semibold text-gray-600 uppercase tracking-wide">Historial</span>
          </div>
          <div className="px-3 py-3">
            <ol className="relative border-l-2 border-gray-200 pl-4 space-y-4 ml-1">
              {/* Correction event */}
              {hasCorrectionNote && pendingParsed && (
                <li className="relative">
                  <div className="absolute -left-[21px] top-1 w-3 h-3 rounded-full bg-orange-400 border-2 border-white shadow" />
                  <div className="bg-orange-50 border border-orange-200 rounded-xl px-3 py-2.5">
                    <div className="flex items-center gap-1.5 mb-1">
                      <AlertTriangle className="h-3 w-3 text-orange-600 flex-shrink-0" />
                      <span className="text-[11px] font-bold text-orange-700 uppercase tracking-wide">Corrección marcada</span>
                    </div>
                    {pendingParsed.ts && (
                      <div className="text-[10px] text-orange-500 mb-1">{pendingParsed.ts}</div>
                    )}
                    {pendingParsed.text && (
                      <p className="text-xs text-orange-800 italic">&ldquo;{pendingParsed.text}&rdquo;</p>
                    )}
                  </div>
                </li>
              )}
              {/* Resolution event */}
              {hasResolvedNote && resolvedParsed && (
                <li className="relative">
                  <div className="absolute -left-[21px] top-1 w-3 h-3 rounded-full bg-blue-500 border-2 border-white shadow" />
                  <div className="bg-blue-50 border border-blue-200 rounded-xl px-3 py-2.5">
                    <div className="flex items-center gap-1.5 mb-1">
                      <BadgeCheck className="h-3 w-3 text-blue-600 flex-shrink-0" />
                      <span className="text-[11px] font-bold text-blue-700 uppercase tracking-wide">Corregido</span>
                    </div>
                    {resolvedParsed.ts && (
                      <div className="text-[10px] text-blue-500 mb-1">{resolvedParsed.ts}</div>
                    )}
                    {resolvedParsed.text && (
                      <p className="text-xs text-blue-800 italic">&ldquo;{resolvedParsed.text}&rdquo;</p>
                    )}
                  </div>
                </li>
              )}
            </ol>
          </div>
        </div>
      )}

      {/* ── Action panels ── */}
      {step === 'idle' && (
        <div className="space-y-2">
          {!isPending && !isResolved && (
            <button
              type="button"
              onClick={() => { setNote(''); setStep('marking') }}
              className="w-full flex items-center justify-between px-4 py-3 bg-orange-50 border border-orange-200 rounded-xl text-sm font-semibold text-orange-700 hover:bg-orange-100 active:scale-[0.98] transition-all"
            >
              <div className="flex items-center gap-2">
                <AlertTriangle className="h-4 w-4" />
                Marcar corrección pendiente
              </div>
              <ChevronRight className="h-4 w-4 opacity-60" />
            </button>
          )}
          {isPending && (
            <>
              <button
                type="button"
                onClick={() => { setNote(''); setStep('resolving') }}
                className="w-full flex items-center justify-between px-4 py-3 bg-blue-50 border border-blue-200 rounded-xl text-sm font-semibold text-blue-700 hover:bg-blue-100 active:scale-[0.98] transition-all"
              >
                <div className="flex items-center gap-2">
                  <BadgeCheck className="h-4 w-4" />
                  Marcar como corregido
                </div>
                <ChevronRight className="h-4 w-4 opacity-60" />
              </button>
              <button
                type="button"
                onClick={handleUndo}
                disabled={saving}
                className="w-full flex items-center justify-center gap-2 px-4 py-2.5 bg-white border border-gray-200 rounded-xl text-xs font-semibold text-gray-500 hover:bg-gray-50 transition-all"
              >
                <X className="h-3.5 w-3.5" />
                Quitar corrección pendiente
              </button>
            </>
          )}
          {isResolved && (
            <button
              type="button"
              onClick={handleUndo}
              disabled={saving}
              className="w-full flex items-center justify-center gap-2 px-4 py-2.5 bg-white border border-gray-200 rounded-xl text-xs font-semibold text-gray-500 hover:bg-gray-50 transition-all"
            >
              <X className="h-3.5 w-3.5" />
              Deshacer corrección
            </button>
          )}
        </div>
      )}

      {step === 'marking' && (
        <CorrectionForm
          title="¿Por qué necesita corrección?"
          placeholder="Ej: El monto recibido no coincide, falta $X..."
          color="orange"
          note={note}
          saving={saving}
          onNoteChange={setNote}
          onCancel={() => setStep('idle')}
          onConfirm={handleMarkPending}
          confirmLabel="Marcar pendiente"
        />
      )}

      {step === 'resolving' && (
        <CorrectionForm
          title="¿Cómo y cuándo fue corregido?"
          placeholder="Ej: Lo pusieron en la semana 18, pago del viernes..."
          color="blue"
          note={note}
          saving={saving}
          onNoteChange={setNote}
          onCancel={() => setStep('idle')}
          onConfirm={handleMarkResolved}
          confirmLabel="Confirmar corregido"
        />
      )}
    </div>
  )
}

interface CorrectionFormProps {
  readonly title: string
  readonly placeholder: string
  readonly color: 'orange' | 'blue'
  readonly note: string
  readonly saving: boolean
  readonly onNoteChange: (v: string) => void
  readonly onCancel: () => void
  readonly onConfirm: () => void
  readonly confirmLabel: string
}

function CorrectionForm({ title, placeholder, color, note, saving, onNoteChange, onCancel, onConfirm, confirmLabel }: CorrectionFormProps) {
  const base = color === 'orange'
    ? { wrap: 'bg-orange-50 border-orange-300', label: 'text-orange-800', textarea: 'border-orange-200 focus:ring-orange-400', btn: 'bg-orange-500 hover:bg-orange-600' }
    : { wrap: 'bg-blue-50 border-blue-300', label: 'text-blue-800', textarea: 'border-blue-200 focus:ring-blue-400', btn: 'bg-blue-500 hover:bg-blue-600' }

  return (
    <div className={`rounded-xl border p-4 space-y-3 ${base.wrap}`}>
      <p className={`text-sm font-semibold ${base.label}`}>{title}</p>
      <textarea
        rows={3}
        value={note}
        onChange={e => onNoteChange(e.target.value)}
        placeholder={placeholder}
        className={`w-full text-sm border rounded-xl p-3 resize-none focus:outline-none focus:ring-1 bg-white ${base.textarea}`}
        style={{ fontSize: '16px' }}
      />
      <div className="text-[11px] text-gray-400">
        Se registrará automáticamente la fecha y hora actual.
      </div>
      <div className="flex gap-2 justify-end">
        <button
          type="button"
          onClick={onCancel}
          className="text-xs px-4 py-2 rounded-xl bg-white border border-gray-200 text-gray-600 hover:bg-gray-50 font-semibold"
        >
          Cancelar
        </button>
        <button
          type="button"
          onClick={onConfirm}
          disabled={saving}
          className={`text-xs px-4 py-2 rounded-xl text-white font-bold transition-all ${base.btn} disabled:opacity-50`}
        >
          {saving ? 'Guardando...' : confirmLabel}
        </button>
      </div>
    </div>
  )
}

// ── Main Modal ────────────────────────────────────────────────────────────────

export function EntryDetailModal({ entry, hourlyRate = 25, startInEditMode = false, fromReport = false, sheet = null, backLabel, onClose, onUpdate }: EntryDetailModalProps) {
  const companies = useCompanies() ?? []
  const [activeTab, setActiveTab] = useState<ActiveTab>('detail')
  const [mounted, setMounted] = useState(false)
  // Refresh local copy on update
  const [localEntry, setLocalEntry] = useState<ModalEntry>(entry)

  useEffect(() => { setMounted(true) }, [])

  // Con la edición abierta, cerrar o cambiar de pestaña primero la guarda
  const editExitRef = useRef<EntryEditExit | null>(null)
  const setEditExit = useCallback((exit: EntryEditExit | null) => { editExitRef.current = exit }, [])
  /** Vuelve a montar el detalle (sin la edición, con lo guardado) */
  const [detailRun, setDetailRun] = useState(0)
  /** Se abrió directo a editar y todavía no se salió de esa edición */
  const editFirst = startInEditMode && detailRun === 0
  const afterEdit = (next: () => void) => {
    const exit = editExitRef.current
    if (!exit) { next(); return }
    exit(message => {
      if (message) notify(message)
      next()
    })
  }
  // La X: desde la edición vuelve al detalle; si se abrió directo a editar, a la lista
  const dismiss = () => {
    if (!editExitRef.current) { onClose(); return }
    afterEdit(editFirst ? onClose : () => setDetailRun(n => n + 1))
  }
  useStackedEscape(fromReport, dismiss)
  const selectTab = (tab: ActiveTab) => {
    if (tab === activeTab) return
    afterEdit(() => { setDetailRun(n => n + 1); setActiveTab(tab) })
  }

  const handleUpdate = async () => {
    // Refresh entry data from server
    try {
      const res = await fetch(`/api/entries?id=${localEntry.id}`)
      const data = await res.json()
      if (data.success && data.data?.length) {
        setLocalEntry(data.data[0] as ModalEntry)
      }
    } catch { /* ignore */ }
    onUpdate()
  }

  const isPending = !!(localEntry.correctionPending && !localEntry.correctionResolved)
  const isResolved = !!localEntry.correctionResolved
  const entryCompany = companyOfEntry(localEntry.companyId, companies)
  // Desde la revisión del reporte, el total es el mismo que se ve en su tarjeta
  const calc = sheet ? filledPay(localEntry, entryCompany, sheet).total : entryTotal(localEntry, hourlyRate)
  const tip = localEntry.tip ?? 0
  const { withTips } = useTipsSwitch()
  const resolvedBadge = isResolved ? '✓' : undefined
  const corrBadge = isPending ? 'pendiente' : resolvedBadge

  if (!mounted) return null

  return createPortal(
    <dialog
      open
      aria-label="Detalle de entrada"
      className={`fixed inset-0 flex items-end sm:items-center justify-center w-full h-full max-w-none max-h-none m-0 p-0 bg-transparent border-0 ${fromReport ? 'z-[10000]' : 'z-[9999]'}`}
    >
      {/* Backdrop */}
      <button
        type="button"
        aria-label="Cerrar"
        className="absolute inset-0 bg-black/50 backdrop-blur-[2px]"
        onClick={dismiss}
      />

      {/* Sheet */}
      <div className="relative bg-white w-full max-w-lg rounded-t-3xl sm:rounded-2xl shadow-2xl flex flex-col max-h-[92dvh] sm:max-h-[88dvh]">
        {/* Handle (mobile) */}
        <div className="flex justify-center pt-3 pb-1 sm:hidden">
          <div className="w-10 h-1 bg-gray-200 rounded-full" />
        </div>
        {fromReport && <BackToReport label={backLabel} onClick={() => afterEdit(onClose)} />}

        {/* Header */}
        <div className="flex items-start justify-between px-4 pt-2 pb-3 border-b border-gray-100">
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-base font-bold text-gray-900">
                {localEntry.jobNumber ? <>Trabajo <JobNumber value={localEntry.jobNumber} size="lg" /></> : 'Entrada'}
              </h2>
              {entryCompany && (
                <span className="px-2 py-0.5 rounded-full text-[11px] font-bold text-white" style={{ backgroundColor: entryCompany.color }}>
                  {entryCompany.name}
                </span>
              )}
              {statusBadge(isPending, isResolved)}
            </div>
            <div className="flex items-center gap-3 mt-1">
              <span className="text-xs text-gray-500">{formatShortDateFlorida(localEntry.date)}</span>
              {!!localEntry.duration && (
                <span className="text-xs text-gray-500">{formatDuration(localEntry.duration)}</span>
              )}
              <span className="text-xs font-bold text-emerald-600">{formatCurrency(withTips ? calc + tip : calc)}</span>
              {tip > 0 && (
                <span className="text-xs font-semibold text-emerald-700">{withTips ? `🎉 incl. ${formatCurrency(tip)} propina` : `+ ${formatCurrency(tip)} propina aparte`}</span>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={dismiss}
            className="ml-2 p-2 rounded-xl bg-gray-100 text-gray-500 hover:bg-gray-200 transition-colors flex-shrink-0"
            aria-label="Cerrar"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Tabs */}
        <div className="flex border-b border-gray-100 px-4 gap-0">
          <TabButton
            active={activeTab === 'detail'}
            onClick={() => selectTab('detail')}
            icon={<Briefcase className="h-3.5 w-3.5" />}
            label="Detalle"
          />
          <TabButton
            active={activeTab === 'corrections'}
            onClick={() => selectTab('corrections')}
            icon={<History className="h-3.5 w-3.5" />}
            label="Correcciones"
            badge={corrBadge}
          />
        </div>

        {/* Body (scrollable) */}
        <div className="flex-1 overflow-y-auto px-4 py-4">
          {activeTab === 'detail' && (
            <DetailTab
              key={`${companies.length}-${detailRun}`}
              entry={localEntry}
              companies={companies}
              hourlyRate={hourlyRate}
              startInEditMode={editFirst}
              fromReport={fromReport}
              sheet={sheet}
              onUpdate={handleUpdate}
              onRefresh={handleUpdate}
              onClose={onClose}
              onEditExit={setEditExit}
            />
          )}
          {activeTab === 'corrections' && (
            <CorrectionsTab
              entry={localEntry}
              onUpdate={handleUpdate}
            />
          )}
        </div>
      </div>
    </dialog>,
    document.body
  )
}

interface TabButtonProps {
  readonly active: boolean
  readonly onClick: () => void
  readonly icon: React.ReactNode
  readonly label: string
  readonly badge?: string
}

function TabButton({ active, onClick, icon, label, badge }: TabButtonProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex items-center gap-1.5 px-3 py-3 text-xs font-semibold border-b-2 transition-all ${
        active
          ? 'border-gray-900 text-gray-900'
          : 'border-transparent text-gray-400 hover:text-gray-600'
      }`}
    >
      {icon}
      {label}
      {badge && (
        <span className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold ${
          badge === '✓'
            ? 'bg-blue-100 text-blue-700'
            : 'bg-orange-100 text-orange-700'
        }`}>
          {badge}
        </span>
      )}
    </button>
  )
}

// Re-export for use in search
export type { ModalEntry as SearchEntry }
