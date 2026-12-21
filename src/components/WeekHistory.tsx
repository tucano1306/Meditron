'use client'

import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  AlertTriangle, BadgeCheck, Calendar, CalendarDays, CheckCircle2, ChevronLeft, ChevronRight,
  Hourglass, Printer, Search, X,
} from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { formatCurrency, formatLongDateFlorida, getFloridaDateString } from '@/lib/utils'
import { formatClockHours, formatHM, formatWeekTitle, weekdayShort, weekYears } from '@/lib/display'
import { formatKeyShort, formatTime12 } from '@/lib/report-format'
import { getPayPeriod } from '@/lib/companies'
import { vehicleLabel } from '@/lib/payment-jobs'
import { isJobPaid, PAY_TOLERANCE, weekPayStatus, type WeekPayStatus } from '@/lib/week-payments'
import type { PayFilter } from '@/lib/pay-period-page'
import type { ModalEntry } from './EntryDetailModal'
import { vehicleKind } from '@/lib/vehicle-kind'
// La ventana del trabajo se baja aparte: se abre al tocarlo
import { EntryDetailModal } from './lazy'
import { JobNumber } from './JobNumber'
import { WeeklyPdfButton } from './WeeklyPdfButton'

// Pestaña "Semanas" de las compañías que pagan de lunes a domingo por número
// de trabajo (como Larry's). Cada semana se ve con sus fechas, como la trae el
// reporte de pago, y con sus trabajos a la vista: tocar uno abre su detalle.
// Arriba se busca un trabajo por su número o la semana de una fecha.

// Texto del usuario dentro del HTML de impresión: se escapa para que no se interprete como código
function escapeHtml(text: string): string {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;')
}

const ITEMS_PER_PAGE = 5

interface WeekData {
  id: string
  startDate: string
  endDate: string
  totalHours: number
  entries: ModalEntry[]
}

interface WeekHistoryProps {
  readonly onRefresh?: () => void
  readonly refreshTrigger?: number
  /** Solo las semanas y trabajos de esta compañía */
  readonly companyId?: string
  /** La compañía anota lo que pagó en cada trabajo: se muestra lo que falta cobrar */
  readonly trackCompanyPaid?: boolean
  /** La compañía da número de trabajo: se habla de trabajos (si no, de turnos) */
  readonly trackJobNumber?: boolean
  readonly initialFilter?: PayFilter
}

/** YYYY-MM-DD de una fecha que llega como ISO ("2026-12-07T00:00:00.000Z") */
const keyOf = (iso: string) => iso.slice(0, 10)

/** Monto de un trabajo según la app (el guardado o, si no hay, por la tarifa) */
function entryAmount(entry: ModalEntry, hourlyRate: number): number {
  return entry.calculatedAmount ?? ((entry.duration ?? 0) / 3600) * hourlyRate
}

/** Terminado: el cronómetro ya se detuvo */
const isFinished = (entry: ModalEntry) => entry.duration !== null && entry.endTime !== null

const isPaid = (entry: ModalEntry) => isJobPaid({ amount: 0, companyPaid: entry.companyPaid ?? null })

/** Corrección pedida y todavía sin resolver */
const needsFix = (entry: ModalEntry) => Boolean(entry.correctionPending) && !entry.correctionResolved

/** De lunes a domingo, como el reporte de pago */
function byStart(entries: readonly ModalEntry[]): ModalEntry[] {
  return [...entries].sort((a, b) => a.startTime.localeCompare(b.startTime))
}

/** El número sin # ni espacios y en minúsculas, para buscarlo */
function plainNumber(value: string): string {
  return value.replaceAll(/[#\s]/g, '').toLowerCase()
}

/**
 * Cobro de la semana con lo que la empresa pagó en cada trabajo: lo mismo que
 * calcula el aviso "te debe" del panel.
 */
function weekStatus(week: WeekData, hourlyRate: number, today: string): WeekPayStatus | null {
  const finished = week.entries.filter(isFinished)
  if (finished.length === 0) return null
  const jobs = finished.map(e => ({ amount: entryAmount(e, hourlyRate), companyPaid: e.companyPaid ?? null }))
  const totalPay = jobs.reduce((sum, job) => sum + job.amount, 0)
  return weekPayStatus({ end: keyOf(week.endDate), totalPay, totalSeconds: 0, payment: null, entries: jobs }, today, { byJob: true })
}

// "Por cobrar" son las semanas con trabajos sin ningún pago, como el aviso
// "te debe": lo pagado de menos en un trabajo ya pagado no cuenta
const isOwedState = (status: WeekPayStatus | null) => status?.state === 'owed'
const isPaidState = (status: WeekPayStatus | null) => status?.state === 'paid' || status?.state === 'short' || status?.state === 'over'

// ── Etiquetas ─────────────────────────────────────────────────────────────────

const PILL = 'inline-flex flex-shrink-0 items-center gap-0.5 whitespace-nowrap rounded-full border px-1.5 py-0.5 text-[10px] font-bold uppercase'
const TONE = {
  paid: 'border-emerald-200 bg-emerald-50 text-emerald-700',
  owed: 'border-amber-300 bg-amber-50 text-amber-800',
  short: 'border-red-200 bg-red-50 text-red-700',
  fix: 'border-orange-300 bg-orange-100 text-orange-700',
  fixed: 'border-blue-300 bg-blue-100 text-blue-700',
  live: 'border-emerald-300 bg-emerald-100 text-emerald-700',
  pending: 'border-amber-300 bg-amber-100 text-amber-700',
}

/** Cómo va el cobro de un trabajo (nada si no hay nada que decir) */
function JobPill({ entry, amount, trackPaid, weekEnded }: { readonly entry: ModalEntry; readonly amount: number; readonly trackPaid: boolean; readonly weekEnded: boolean }) {
  if (needsFix(entry)) {
    return <span className={`${PILL} ${TONE.fix}`}><AlertTriangle className="h-2.5 w-2.5" />Corrección</span>
  }
  if (trackPaid && isPaid(entry)) {
    const missing = Math.round((amount - (entry.companyPaid ?? 0)) * 100) / 100
    return missing > PAY_TOLERANCE
      ? <span className={`${PILL} ${TONE.short}`}><AlertTriangle className="h-2.5 w-2.5" />Faltan {formatCurrency(missing)}</span>
      : <span className={`${PILL} ${TONE.paid}`}><CheckCircle2 className="h-2.5 w-2.5" />Revisado</span>
  }
  if (entry.correctionResolved) {
    return <span className={`${PILL} ${TONE.fixed}`}><BadgeCheck className="h-2.5 w-2.5" />Corregido</span>
  }
  if (trackPaid && weekEnded) {
    return <span className={`${PILL} ${TONE.owed}`}><Hourglass className="h-2.5 w-2.5" />Por cobrar</span>
  }
  return null
}

/** Las etiquetas de la semana: correcciones, lo que falta cobrar o si ya se revisó toda */
function WeekBadges({ entries, status, trackPaid, isCurrent }: { readonly entries: readonly ModalEntry[]; readonly status: WeekPayStatus | null; readonly trackPaid: boolean; readonly isCurrent: boolean }) {
  const finished = entries.filter(isFinished)
  const badges: ReactNode[] = []
  if (isCurrent) {
    badges.push(<span key="now" className={`${PILL} ${TONE.live}`}>Esta semana</span>)
  }
  if (finished.some(needsFix)) {
    badges.push(<span key="fix" className={`${PILL} ${TONE.fix}`}><AlertTriangle className="h-2.5 w-2.5" />Corrección</span>)
  } else if (finished.some(e => e.correctionResolved)) {
    badges.push(<span key="fixed" className={`${PILL} ${TONE.fixed}`}><BadgeCheck className="h-2.5 w-2.5" />Corregido</span>)
  }
  if (trackPaid && finished.length > 0) {
    if (status && isOwedState(status)) {
      badges.push(<span key="owed" className={`${PILL} ${TONE.owed}`}><Hourglass className="h-2.5 w-2.5" />Por cobrar {formatCurrency(status.unpaid)}</span>)
    } else if (finished.every(isPaid)) {
      badges.push(
        <span key="paid" className={`${PILL} relative overflow-hidden border-transparent bg-gradient-to-r from-green-500 to-emerald-500 text-white shadow`}>
          <CheckCircle2 className="h-2.5 w-2.5" />
          Revisado
          <span className="absolute inset-0 bg-gradient-to-r from-transparent via-white/30 to-transparent animate-shimmer" />
        </span>
      )
    } else if (!isCurrent) {
      badges.push(<span key="pending" className={`${PILL} ${TONE.pending}`}>Sin revisar</span>)
    }
  }
  if (badges.length === 0) return null
  return <div className="mt-1.5 flex flex-wrap items-center gap-1.5">{badges}</div>
}

// ── Un trabajo dentro de la semana ────────────────────────────────────────────

/** El día del trabajo como en un calendario: "LUN" y "7" */
function DayChip({ date }: { readonly date: string }) {
  return (
    <span className="day-chip flex w-9 flex-shrink-0 flex-col items-center rounded-lg bg-ink/[0.05] py-1 leading-none">
      <span className="text-[10px] font-semibold uppercase text-ink-3">{weekdayShort(date)}</span>
      <span className="mt-0.5 text-[17px] font-bold text-ink">{Number(date.slice(8, 10))}</span>
    </span>
  )
}

interface JobRowProps {
  readonly entry: ModalEntry
  readonly amount: number
  readonly trackPaid: boolean
  readonly weekEnded: boolean
  readonly onOpen: (entry: ModalEntry) => void
}

function JobRow({ entry, amount, trackPaid, weekEnded, onOpen }: JobRowProps) {
  const date = keyOf(entry.date)
  const name = entry.jobNumber
    ? <JobNumber value={entry.jobNumber} size="sm" className="block text-ink" />
    : <span className="block text-[14px] font-semibold text-ink">{formatTime12(entry.startTime)}</span>

  // En curso: se ve, pero se abre al detener el cronómetro
  if (!isFinished(entry)) {
    return (
      <div className="flex items-center gap-2 py-2.5 pl-3 pr-2.5">
        <DayChip date={date} />
        <div className="min-w-0 flex-1">
          {name}
          <span className="mt-0.5 block text-[11px] text-ink-2">Empezó {formatTime12(entry.startTime)}</span>
        </div>
        <span className={`${PILL} ${TONE.live}`}>
          <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse" />
          En curso
        </span>
      </div>
    )
  }

  const details = [formatHM(entry.duration ?? 0), vehicleLabel(entry.vehicle)].filter(Boolean).join(' · ')
  return (
    <button
      type="button"
      onClick={() => onOpen(entry)}
      data-guide={trackPaid ? 'week-job' : undefined}
      className="flex w-full items-center gap-2 rounded-[inherit] py-2.5 pl-3 pr-2.5 text-left touch-manipulation"
    >
      <DayChip date={date} />
      <span className="min-w-0 flex-1">
        {name}
        <span className="mt-0.5 block truncate text-[11px] text-ink-2">{details}</span>
      </span>
      <span className="flex flex-shrink-0 flex-col items-end gap-1">
        <span className="text-[14px] font-bold tabular-nums text-ink">{formatCurrency(amount)}</span>
        <JobPill entry={entry} amount={amount} trackPaid={trackPaid} weekEnded={weekEnded} />
      </span>
      <ChevronRight className="-ml-0.5 h-3.5 w-3.5 flex-shrink-0 text-ink-4" />
    </button>
  )
}

// ── Una semana ────────────────────────────────────────────────────────────────

interface WeekCardProps {
  readonly week: WeekData
  readonly status: WeekPayStatus | null
  readonly hourlyRate: number
  readonly today: string
  readonly trackPaid: boolean
  readonly words: { readonly one: string; readonly many: string }
  readonly companyId?: string
  readonly isHit: (entry: ModalEntry) => boolean
  readonly onOpen: (entry: ModalEntry) => void
  /** El color de la tarjeta: la de al lado tiene otro (la semana en curso, verde) */
  readonly tone: string
}

/** Cada semana con otro color que la de al lado */
const WEEK_TONES = ['card-tone-sky', 'card-tone-violet', 'card-tone-teal'] as const

/** El color de cada trabajo: el de su vehículo, o el aviso si se busca o hay que corregirlo */
function rowTone(entry: ModalEntry, hit: boolean): string {
  if (hit) return 'row-hit'
  if (needsFix(entry)) return 'row-fix'
  const kind = vehicleKind(entry.vehicle)
  return kind === 'sprinter' || kind === 'mini-bus' || kind === 'motorcoach' ? `row-tone-${kind}` : 'row-tone-other'
}

function WeekCard({ week, status, hourlyRate, today, trackPaid, words, companyId, isHit, onOpen, tone }: WeekCardProps) {
  const start = keyOf(week.startDate)
  const end = keyOf(week.endDate)
  const isCurrent = start <= today && today <= end
  const entries = byStart(week.entries)
  const finished = entries.filter(isFinished)
  const total = finished.reduce((sum, e) => sum + entryAmount(e, hourlyRate), 0)
  const paidCount = finished.filter(isPaid).length

  return (
    <div className={`card-depth overflow-hidden rounded-2xl ${isCurrent ? 'card-tone-emerald ring-2 ring-emerald-400/70' : tone}`}>
      <div className="flex items-start justify-between gap-3 px-3 pt-3 pb-2.5">
        <div className="min-w-0">
          <div className="text-[15px] font-bold leading-snug text-ink">{formatWeekTitle(start, end)}</div>
          <div className="mt-0.5 text-[11px] text-ink-2">
            {weekYears(start, end)} · {entries.length} {entries.length === 1 ? words.one : words.many}
          </div>
          <WeekBadges entries={entries} status={status} trackPaid={trackPaid} isCurrent={isCurrent} />
        </div>
        <div className="flex-shrink-0 text-right">
          <div className="text-[13px] font-semibold tabular-nums text-ink">{formatClockHours(week.totalHours)}</div>
          <div className="text-[16px] font-bold tabular-nums text-emerald-700">{formatCurrency(total)}</div>
        </div>
      </div>

      <ul className="space-y-1.5 px-2 pb-2">
        {entries.map(entry => (
          <li key={entry.id} className={`card-row ${rowTone(entry, isHit(entry))}`}>
            <JobRow
              entry={entry}
              amount={entryAmount(entry, hourlyRate)}
              trackPaid={trackPaid}
              weekEnded={end < today}
              onOpen={onOpen}
            />
          </li>
        ))}
      </ul>

      {(companyId || (trackPaid && finished.length > 0)) && (
        <div className="flex items-center justify-between gap-2 border-t border-ink/[0.08] bg-ink/[0.02] px-3 py-2">
          <span className="text-[11px] text-ink-2">
            {trackPaid && finished.length > 0 && `${paidCount} de ${finished.length} revisados`}
          </span>
          {companyId && <WeeklyPdfButton companyId={companyId} date={start} label="PDF de la semana" />}
        </div>
      )}
    </div>
  )
}

// ── Búsqueda ──────────────────────────────────────────────────────────────────

interface WeekSearchProps {
  readonly query: string
  readonly day: string
  readonly today: string
  readonly jobNumbers: boolean
  readonly onQuery: (query: string) => void
  readonly onDay: (day: string) => void
}

/** El número de trabajo y, al lado, el calendario del teléfono para ir a la semana de una fecha */
function WeekSearch({ query, day, today, jobNumbers, onQuery, onDay }: WeekSearchProps) {
  return (
    <div className="flex items-stretch gap-2">
      {jobNumbers && (
        <div className="relative min-w-0 flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-3" />
          <input
            type="text"
            inputMode="numeric"
            enterKeyHint="search"
            value={query}
            onChange={e => onQuery(e.target.value)}
            placeholder="# de trabajo"
            aria-label="Buscar por número de trabajo"
            className="w-full rounded-xl border border-ink/[0.16] bg-white py-2 pl-9 pr-9 text-ink placeholder:text-ink-3 focus:border-brand focus:outline-none"
            style={{ fontSize: '16px' }}
          />
          {query && (
            <button type="button" onClick={() => onQuery('')} aria-label="Borrar el número" className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded-full p-1.5 text-ink-3 hover:bg-ink/[0.06] touch-manipulation">
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      )}
      <label className={`relative flex flex-shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-xl border px-3 text-[13px] font-semibold text-ink ${day ? 'border-brand bg-brand-soft' : 'border-ink/[0.16] bg-white'} ${jobNumbers ? '' : 'flex-1 py-2'}`}>
        <CalendarDays className="h-4 w-4" />
        {day ? formatKeyShort(day) : 'Fecha'}
        <input
          type="date"
          value={day}
          max={today}
          onChange={e => onDay(e.target.value)}
          // En la computadora el calendario solo se abre con su icono: se abre al tocar cualquier parte
          onClick={e => { if (globalThis.matchMedia?.('(pointer: fine)').matches) e.currentTarget.showPicker?.() }}
          aria-label="Ir a la semana de una fecha"
          className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
        />
      </label>
    </div>
  )
}

// ── Impresión ─────────────────────────────────────────────────────────────────

function printWeeks(weeks: readonly WeekData[], hourlyRate: number) {
  const printWindow = window.open('', '_blank')
  if (!printWindow) return

  let allHours = 0
  let allPay = 0
  const weeksHtml = weeks.map(week => {
    const start = keyOf(week.startDate)
    const end = keyOf(week.endDate)
    const entries = byStart(week.entries)
    const total = entries.filter(isFinished).reduce((sum, e) => sum + entryAmount(e, hourlyRate), 0)
    allHours += week.totalHours
    allPay += total
    return `
      <div class="week">
        <div class="week-header">
          <div class="week-title">📅 ${formatWeekTitle(start, end)} · ${weekYears(start, end)}</div>
        </div>
        <div class="week-summary">
          <div class="summary-item"><div class="summary-label">Horas</div><div class="summary-value">${formatClockHours(week.totalHours)}</div></div>
          <div class="summary-item"><div class="summary-label">Total</div><div class="summary-value">${formatCurrency(total)}</div></div>
          <div class="summary-item"><div class="summary-label">Trabajos</div><div class="summary-value">${entries.length}</div></div>
        </div>
        <div class="entries">
          ${entries.map(entry => `
            <div class="entry">
              <div>
                <div class="entry-date">
                  ${formatKeyShort(keyOf(entry.date))}
                  ${entry.jobNumber ? `<span class="job-badge">#${escapeHtml(entry.jobNumber)}</span>` : ''}
                </div>
                <div class="entry-time">${formatTime12(entry.startTime)} → ${entry.endTime ? formatTime12(entry.endTime) : 'En curso'}</div>
              </div>
              <div style="text-align: right;">
                <div class="entry-duration">${isFinished(entry) ? formatHM(entry.duration ?? 0) : '-'}</div>
                <div class="entry-earnings">${isFinished(entry) ? formatCurrency(entryAmount(entry, hourlyRate)) : '-'}</div>
              </div>
            </div>
          `).join('')}
        </div>
      </div>
    `
  }).join('')

  printWindow.document.documentElement.innerHTML = `
    <!DOCTYPE html>
    <html>
    <head>
      <title>Historial de Semanas - Meditron</title>
      <style>
        body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; padding: 20px; color: #333; }
        h1 { color: #059669; font-size: 24px; margin-bottom: 8px; }
        .subtitle { color: #6b7280; font-size: 14px; margin-bottom: 24px; }
        .week { border: 1px solid #e5e7eb; border-radius: 8px; margin-bottom: 16px; page-break-inside: avoid; }
        .week-header { background: linear-gradient(to right, #ecfdf5, #d1fae5); padding: 12px 16px; border-bottom: 1px solid #e5e7eb; }
        .week-title { font-weight: 600; font-size: 16px; color: #065f46; }
        .week-summary { display: flex; justify-content: space-between; padding: 12px 16px; background: #f9fafb; }
        .summary-item { text-align: center; }
        .summary-label { font-size: 11px; color: #6b7280; }
        .summary-value { font-size: 18px; font-weight: 700; color: #059669; }
        .entries { padding: 12px 16px; }
        .entry { display: flex; justify-content: space-between; padding: 8px 0; border-bottom: 1px solid #f3f4f6; }
        .entry:last-child { border-bottom: none; }
        .entry-date { font-size: 13px; color: #374151; }
        .entry-time { font-size: 12px; color: #6b7280; }
        .entry-duration { font-size: 14px; font-weight: 600; color: #1f2937; }
        .entry-earnings { font-size: 14px; font-weight: 600; color: #059669; }
        .job-badge { background: linear-gradient(to right, #3b82f6, #4f46e5); color: white; padding: 2px 8px; border-radius: 6px; font-size: 12px; font-weight: 700; }
        .total-section { margin-top: 24px; padding: 16px; background: linear-gradient(to right, #059669, #10b981); color: white; border-radius: 8px; }
        .total-row { display: flex; justify-content: space-between; margin-bottom: 8px; }
        .total-label { font-size: 14px; opacity: 0.9; }
        .total-value { font-size: 20px; font-weight: 700; }
        @media print { body { padding: 0; } .week { break-inside: avoid; } }
      </style>
    </head>
    <body>
      <h1>📊 Historial de Semanas</h1>
      <p class="subtitle">Control de Horas - Meditron | Generado: ${formatLongDateFlorida(new Date())}</p>
      ${weeksHtml}
      <div class="total-section">
        <div class="total-row"><span class="total-label">Total Horas:</span><span class="total-value">${formatClockHours(allHours)}</span></div>
        <div class="total-row"><span class="total-label">Total Ganancias:</span><span class="total-value">${formatCurrency(allPay)}</span></div>
      </div>
    </body>
    </html>
  `
  setTimeout(() => {
    printWindow.print()
  }, 250)
}

// ── Historial ─────────────────────────────────────────────────────────────────

function EmptyCard({ text }: { readonly text: string }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg flex items-center gap-2">
          <Calendar className="h-5 w-5" />
          Historial de Semanas
        </CardTitle>
      </CardHeader>
      <CardContent>
        <div className="text-center text-gray-500 py-8">{text}</div>
      </CardContent>
    </Card>
  )
}

export function WeekHistory({ onRefresh, refreshTrigger = 0, companyId, trackCompanyPaid = false, trackJobNumber = true, initialFilter = 'all' }: Readonly<WeekHistoryProps>) {
  const [filter, setFilter] = useState<PayFilter>(trackCompanyPaid ? initialFilter : 'all')
  const [currentPage, setCurrentPage] = useState(1)
  // Lo que se busca: número de trabajo y/o una fecha (YYYY-MM-DD)
  const [query, setQuery] = useState('')
  const [day, setDay] = useState('')
  const [selected, setSelected] = useState<ModalEntry | null>(null)
  const [reloadToken, setReloadToken] = useState(0)
  const [loaded, setLoaded] = useState<{ key: string; weeks: WeekData[]; hourlyRate: number } | null>(null)
  const topRef = useRef<HTMLDivElement>(null)

  const requestKey = `${companyId ?? ''}|${refreshTrigger}|${reloadToken}`
  useEffect(() => {
    let cancelled = false
    const params = companyId ? `?companyId=${encodeURIComponent(companyId)}` : ''
    Promise.all([
      fetch(`/api/weeks${params}`).then(res => res.json()),
      fetch(`/api/dashboard${params}`).then(res => res.json()),
    ])
      .then(([weeksData, dashboardData]) => {
        if (cancelled) return
        setLoaded(prev => ({
          key: requestKey,
          weeks: weeksData.success ? weeksData.data : prev?.weeks ?? [],
          hourlyRate: dashboardData.success ? dashboardData.data.hourlyRate || 25 : prev?.hourlyRate ?? 25,
        }))
      })
      .catch(error => {
        console.error('Error fetching weeks:', error)
        if (!cancelled) setLoaded(prev => prev ?? { key: requestKey, weeks: [], hourlyRate: 25 })
      })
    return () => { cancelled = true }
  }, [companyId, requestKey])

  // Tras guardar o borrar desde la ventana del trabajo
  const handleChanged = () => {
    setReloadToken(token => token + 1)
    onRefresh?.()
  }

  if (!loaded) return <EmptyCard text="Cargando..." />
  const { weeks, hourlyRate } = loaded
  if (weeks.length === 0) return <EmptyCard text="No hay semanas registradas" />

  const words = trackJobNumber ? { one: 'trabajo', many: 'trabajos' } : { one: 'turno', many: 'turnos' }

  // Lo que falta cobrar (solo si la compañía anota lo que paga en cada trabajo)
  const today = getFloridaDateString()
  const statuses = new Map(weeks.map(week => [week.id, trackCompanyPaid ? weekStatus(week, hourlyRate, today) : null]))
  const owedWeeks = weeks.filter(week => isOwedState(statuses.get(week.id) ?? null))
  const paidCount = weeks.filter(week => isPaidState(statuses.get(week.id) ?? null)).length
  const owedTotal = owedWeeks.reduce((sum, week) => sum + (statuses.get(week.id)?.unpaid ?? 0), 0)
  const showFilter = trackCompanyPaid && (owedWeeks.length > 0 || paidCount > 0)
  const filters: { value: PayFilter; label: string }[] = [
    { value: 'all', label: 'Todas' },
    { value: 'owed', label: owedWeeks.length > 0 ? `Por cobrar (${owedWeeks.length})` : 'Por cobrar' },
    { value: 'paid', label: 'Pagadas' },
  ]

  // La búsqueda mira todas las semanas, sin el filtro de cobro
  const jobQuery = trackJobNumber ? plainNumber(query) : ''
  const searching = jobQuery !== '' || day !== ''
  const dayWeek = day ? getPayPeriod(day, 1) : null
  const matchesJob = (entry: ModalEntry) => jobQuery !== '' && entry.jobNumber != null && plainNumber(entry.jobNumber).includes(jobQuery)
  const isHit = (entry: ModalEntry) => (jobQuery === '' ? day !== '' && keyOf(entry.date) === day : matchesJob(entry))
  const listed = weeks.filter(week => {
    if (searching) {
      return (day === '' || (keyOf(week.startDate) <= day && day <= keyOf(week.endDate)))
        && (jobQuery === '' || week.entries.some(matchesJob))
    }
    const status = statuses.get(week.id) ?? null
    if (filter === 'owed') return isOwedState(status)
    if (filter === 'paid') return isPaidState(status)
    return true
  })

  let searchText = ''
  if (searching) {
    const hits = listed.reduce((sum, week) => sum + week.entries.filter(isHit).length, 0)
    const count = (n: number) => `${n} ${n === 1 ? words.one : words.many}`
    const weekText = dayWeek ? `la semana del ${formatKeyShort(dayWeek.start)} al ${formatKeyShort(dayWeek.end)}` : ''
    const number = query.trim().replace(/^#/, '')
    if (jobQuery === '') {
      if (listed.length === 0) searchText = `No tienes ${words.many} en ${weekText}.`
      else searchText = `${weekText.charAt(0).toUpperCase()}${weekText.slice(1)} · ${hits === 0 ? `ningún ${words.one}` : count(hits)} el ${formatKeyShort(day)}`
    } else if (listed.length === 0) {
      searchText = dayWeek ? `No encontré el #${number} en ${weekText}.` : `No encontré el ${words.one} #${number}.`
    } else {
      searchText = `${count(hits)} con el #${number}${dayWeek ? ` en ${weekText}` : ''}`
    }
  }

  // Paginación
  const totalPages = Math.max(1, Math.ceil(listed.length / ITEMS_PER_PAGE))
  const page = Math.min(currentPage, totalPages)
  const pageWeeks = listed.slice((page - 1) * ITEMS_PER_PAGE, page * ITEMS_PER_PAGE)
  const goToPage = (next: number) => {
    setCurrentPage(next)
    topRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }
  const search = (patch: { query?: string; day?: string }) => {
    if (patch.query !== undefined) setQuery(patch.query)
    if (patch.day !== undefined) setDay(patch.day)
    setCurrentPage(1)
  }

  return (
    <>
      <Card>
        <CardHeader className="px-3 sm:px-6">
          <div className="flex items-center justify-between">
            <CardTitle className="text-base sm:text-lg flex items-center gap-2">
              <Calendar className="h-4 w-4 sm:h-5 sm:w-5" />
              Historial de Semanas
              <span className="text-xs font-normal text-gray-500">({weeks.length})</span>
            </CardTitle>
            <Button
              variant="outline"
              size="sm"
              onClick={() => printWeeks(weeks, hourlyRate)}
              className="flex items-center gap-1.5 text-emerald-600 border-emerald-200 hover:bg-emerald-50 hover:border-emerald-300 touch-manipulation"
            >
              <Printer className="h-4 w-4" />
              <span className="hidden sm:inline">Imprimir todo</span>
            </Button>
          </div>
        </CardHeader>
        <CardContent className="px-3 sm:px-6">
          <div ref={topRef} className="scroll-mt-20 space-y-2">
            <WeekSearch
              query={query}
              day={day}
              today={today}
              jobNumbers={trackJobNumber}
              onQuery={value => search({ query: value })}
              onDay={value => search({ day: value })}
            />
            {searching ? (
              <div className={`flex items-center justify-between gap-2 rounded-lg px-3 py-2 text-[12px] ${listed.length > 0 ? 'bg-amber-50 text-amber-900' : 'bg-ink/[0.05] text-ink'}`}>
                <span className="min-w-0">{searchText}</span>
                <button type="button" onClick={() => search({ query: '', day: '' })} className="flex-shrink-0 font-semibold underline underline-offset-2 touch-manipulation">
                  Ver todas
                </button>
              </div>
            ) : (
              <>
                {showFilter && (
                  <div className="grid grid-cols-3 gap-1 rounded-xl bg-ink/[0.06] p-1" role="tablist" aria-label="Filtrar semanas">
                    {filters.map(f => (
                      <button
                        key={f.value}
                        type="button"
                        role="tab"
                        aria-selected={filter === f.value}
                        onClick={() => { setFilter(f.value); setCurrentPage(1) }}
                        className={`rounded-lg py-1.5 text-[12px] font-semibold transition-all touch-manipulation ${filter === f.value ? 'bg-white text-ink shadow-sm' : 'text-ink-2 hover:text-ink'}`}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>
                )}
                {filter === 'owed' && owedWeeks.length > 0 ? (
                  <div className="flex items-center justify-between rounded-lg bg-amber-50 px-3 py-2 text-[13px] text-amber-900">
                    <span>Falta cobrar</span>
                    <span className="font-bold tabular-nums">{formatCurrency(owedTotal)}</span>
                  </div>
                ) : null}
                <p className="px-1 text-[12px] text-ink-2">
                  {trackCompanyPaid
                    ? `Toca un ${words.one} para ver su detalle o anotar lo que te pagó la empresa.`
                    : `Toca un ${words.one} para ver su detalle o editarlo.`}
                </p>
              </>
            )}
          </div>

          {!searching && listed.length === 0 && (
            <div className="py-6 text-center text-[13px] text-ink-2">
              {filter === 'owed' ? '¡Todo cobrado! No hay trabajos pendientes de pago.' : 'Todavía no hay semanas con todos sus trabajos pagados.'}
            </div>
          )}

          <div className="mt-3 space-y-3">
            {pageWeeks.map((week, i) => (
              <WeekCard
                key={week.id}
                tone={WEEK_TONES[i % WEEK_TONES.length]}
                week={week}
                status={statuses.get(week.id) ?? null}
                hourlyRate={hourlyRate}
                today={today}
                trackPaid={trackCompanyPaid}
                words={words}
                companyId={companyId}
                isHit={searching ? isHit : () => false}
                onOpen={setSelected}
              />
            ))}
          </div>

          {totalPages > 1 && (
            <div className="flex items-center justify-between mt-4 pt-4 border-t">
              <Button
                variant="outline"
                size="sm"
                onClick={() => goToPage(Math.max(1, page - 1))}
                disabled={page === 1}
                className="flex items-center gap-1 touch-manipulation"
              >
                <ChevronLeft className="h-4 w-4" />
                <span className="hidden sm:inline">Anterior</span>
              </Button>
              <span className="text-sm text-gray-500">
                {page} / {totalPages}
              </span>
              <Button
                variant="outline"
                size="sm"
                onClick={() => goToPage(Math.min(totalPages, page + 1))}
                disabled={page === totalPages}
                className="flex items-center gap-1 touch-manipulation"
              >
                <span className="hidden sm:inline">Siguiente</span>
                <ChevronRight className="h-4 w-4" />
              </Button>
            </div>
          )}
        </CardContent>
      </Card>

      {selected && (
        <EntryDetailModal
          entry={selected}
          hourlyRate={hourlyRate}
          onClose={() => setSelected(null)}
          onUpdate={handleChanged}
        />
      )}
    </>
  )
}
