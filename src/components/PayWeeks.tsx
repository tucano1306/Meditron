'use client'

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { ChevronDown, ChevronRight, Clock, Flame, FileText, Coffee, Loader2 } from 'lucide-react'
import { overtimeRulesOf, rateOf, weekLabel, type Company, type PayRule } from '@/lib/companies'
import { extrasNames } from '@/lib/job-pay'
import { getFloridaDateString } from '@/lib/utils'
import { breakLabel, formatKeyShort, formatTime12, money, noteText } from '@/lib/report-format'
import { formatHM, formatHMShort, formatRange, shownColor, withAlpha } from '@/lib/display'
import type { PayPeriodSummary, PeriodEntry } from '@/lib/pay-periods'
import type { ModalEntry } from './EntryDetailModal'
// La ventana se baja aparte: se abre al tocar un turno
import { EntryDetailModal } from './lazy'
import { WeeklyPdfButton } from './WeeklyPdfButton'
import { PayDetail, payDetailOf } from './PayDetail'
import { JobNumber } from './JobNumber'
import { ExportCard } from './ExportCard'
import { WeeklyReportSender } from './WeeklyReportSender'
import { MarkOlderPaid, PayStatusPill, WeekPaymentPanel } from './WeekPayment'
import { weekPayStatus, type WeekPayState } from '@/lib/week-payments'
import { capitalize, payFrequencyOf, payPeriodOf, periodWords, previousPayPeriod, type PeriodWords } from '@/lib/pay-schedule'
import { isSingleWeek, type DateRange } from '@/lib/date-keys'
import type { PayFilter } from '@/lib/pay-period-page'
import { usePayPeriodPages } from '@/hooks/usePayPeriodPages'
import { LoadMore } from '@/components/ui/LoadMore'
import { BottomSheet } from '@/components/ui/BottomSheet'

// Vistas de una compañía agrupadas por su semana de pago (el día de inicio que
// configuró, con overtime si aplica): lista de semanas y resumen con gráfica.
// El registro manual de entrada y salida está en AddHoursForm.

/** Periodos por página en la lista: más al bajar */
const PAGE_SIZE = 8
const CHART_WEEKS = 8

interface PayWeeksProps {
  readonly company: Company
  readonly refreshTrigger?: number
  readonly onRefresh?: () => void
}

export type { PayFilter } from '@/lib/pay-period-page'

interface PeriodsData {
  current: PayPeriodSummary
  periods: PayPeriodSummary[]
}

/** Periodos desde `from` (YYYY-MM-DD) y el actual */
function usePayPeriods(company: Company, refreshTrigger: number, from: string) {
  const [data, setData] = useState<PeriodsData | null>(null)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(() => {
    fetch(`/api/pay-periods?companyId=${encodeURIComponent(company.id)}&from=${from}`)
      .then(res => res.json())
      .then(result => {
        if (result.success) {
          setData(result.data)
          setError(null)
        } else {
          setError(result.error || `Error al cargar ${company.name}`)
        }
      })
      .catch(() => setError('Error de conexión'))
  }, [company.id, company.name, from])

  useEffect(() => {
    load()
  }, [load, refreshTrigger])

  return { data, error, reload: load }
}

function latestRate(company: Company): number {
  return company.payRules[company.payRules.length - 1]?.hourlyRate ?? 0
}

function Loading({ company }: { readonly company: Company }) {
  return <div className="py-8 text-center text-[13px] text-ink-2">Cargando {company.name}...</div>
}

// ── Desglose de una semana ────────────────────────────────────────────────────

/** Barra hacia el límite de overtime (solo con overtime semanal y periodos de una semana) */
function OvertimeMeter({ period }: { readonly period: PayPeriodSummary }) {
  const ot = overtimeRulesOf(period.rule)
  if (!ot || period.rule.payType !== 'weekly_overtime' || !isSingleWeek(period)) return null
  const threshold = ot.thresholdHours * 3600
  const percent = Math.min(period.totalSeconds / threshold, 1) * 100
  const remaining = threshold - period.totalSeconds
  const inOvertime = remaining <= 0
  return (
    <div className="mt-3">
      <div className="h-2.5 rounded-full bg-ink/[0.08] overflow-hidden">
        <div
          className={`h-full rounded-full transition-[width] duration-700 ${inOvertime ? 'bg-[#d9730d]' : 'bg-brand'}`}
          style={{ width: `${percent}%` }}
        />
      </div>
      <div className="flex justify-between mt-1 text-[11px] text-ink-2">
        <span>0 h</span>
        <span className={inOvertime ? 'font-semibold text-[#9a4a0b]' : ''}>
          {inOvertime
            ? `${formatHM(-remaining)} en overtime (${ot.multiplier}x)`
            : `Faltan ${formatHM(remaining)} para overtime`}
        </span>
        <span>{ot.thresholdHours} h</span>
      </div>
    </div>
  )
}

function Stat({ label, value, sub, accent = false }: { readonly label: string; readonly value: string; readonly sub?: string; readonly accent?: boolean }) {
  return (
    <div className="px-2 py-2 text-center">
      <div className="text-[10px] uppercase tracking-wide text-ink-3">{label}</div>
      <div className={`text-[15px] font-bold ${accent ? 'text-[#9a4a0b]' : 'text-ink'}`}>{value}</div>
      {sub && <div className="text-[11px] text-ink-2">{sub}</div>}
    </div>
  )
}

/** "$30" o, con una hora por vehículo, "$25–$30" */
function ratesText(rates: readonly number[]): string {
  const low = Math.min(...rates)
  const high = Math.max(...rates)
  return low === high ? `$${low}` : `$${low}–$${high}`
}

/** `vehicles`: la compañía registra el vehículo (cada trabajo va con la hora del suyo) */
function rateLabel(rule: PayRule, vehicles: boolean): { regular: string; extra: string | null } {
  const ot = overtimeRulesOf(rule)
  const rates = [rule.hourlyRate, ...(vehicles ? (rule.vehicleRates ?? []).map(item => item.rate) : [])]
  return {
    regular: `Regular · ${ratesText(rates)}`,
    extra: ot ? `Extra · ${ratesText(rates.map(rate => rate * ot.multiplier))}` : null,
  }
}

/** Garantía de horas, driving time y propinas que paga la compañía en el periodo, dentro del total */
function ExtrasLine({ period }: { readonly period: PayPeriodSummary }) {
  if (period.extrasPay <= 0) return null
  return (
    <div className="mt-1.5 flex items-center justify-between gap-2 rounded-lg bg-ink/[0.03] px-3 py-1.5 text-[12px]">
      <span className="text-ink-2">{extrasNames(period.entries)} (ya en el total)</span>
      <span className="flex-shrink-0 font-semibold tabular-nums text-ink">{money(period.extrasPay)}</span>
    </div>
  )
}

function PayBreakdown({ period, vehicles }: { readonly period: PayPeriodSummary; readonly vehicles: boolean }) {
  return (
    <div>
      <HoursBreakdown period={period} vehicles={vehicles} />
      <ExtrasLine period={period} />
    </div>
  )
}

function HoursBreakdown({ period, vehicles }: { readonly period: PayPeriodSummary; readonly vehicles: boolean }) {
  const labels = rateLabel(period.rule, vehicles)
  if (!labels.extra && period.overtimeSeconds === 0) {
    return (
      <div className="grid grid-cols-2 divide-x divide-ink/[0.08] rounded-lg bg-ink/[0.03]">
        <Stat label="Horas" value={formatHM(period.totalSeconds)} />
        <Stat label="Total" value={money(period.totalPay)} />
      </div>
    )
  }
  return (
    <div className="grid grid-cols-3 divide-x divide-ink/[0.08] rounded-lg bg-ink/[0.03]">
      <Stat label={labels.regular} value={formatHM(period.regularSeconds)} sub={money(period.regularPay)} />
      <Stat label={labels.extra ?? 'Extra'} value={formatHM(period.overtimeSeconds)} sub={money(period.overtimePay)} accent={period.overtimeSeconds > 0} />
      <Stat label="Total" value={money(period.totalPay)} />
    </div>
  )
}

function EntryRow({ entry, rule, company, onOpen }: { readonly entry: PeriodEntry; readonly rule: PayRule; readonly company: Company; readonly onOpen: (entry: PeriodEntry) => void }) {
  const note = noteText(entry.observation)
  // Si la compañía paga con desglose, el mismo esquema de su reporte
  const detail = payDetailOf(entry, [company], rule.hourlyRate)
  const ot = overtimeRulesOf(rule)
  return (
    <button
      type="button"
      onClick={() => onOpen(entry)}
      className="w-full text-left rounded-xl border border-black bg-white px-3.5 py-2.5 shadow-sm hover:bg-ink/[0.02] active:scale-[0.99] transition-all touch-manipulation"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-ink-3">
            {formatKeyShort(entry.date.slice(0, 10))}
          </div>
          {entry.jobNumber && <JobNumber value={entry.jobNumber} className="block text-ink" />}
          <div className="font-mono text-[14px] font-semibold text-ink">
            {formatTime12(entry.startTime)}
            <span className="mx-1.5 text-ink-4">→</span>
            {entry.endTime ? formatTime12(entry.endTime) : ''}
          </div>
        </div>
        <div className="text-right flex-shrink-0">
          <div className="text-[14px] font-bold text-ink">{formatHM(entry.duration ?? 0)}</div>
          <div className="text-[12px] font-semibold text-emerald-700">{money(entry.amount)}</div>
        </div>
      </div>
      {entry.breakSeconds > 0 && (
        <div className="mt-1 flex items-center gap-1 text-[11px] text-ink-2">
          <Coffee className="h-3 w-3" />
          {breakLabel(entry.breakSeconds)} de break sin pago descontado
        </div>
      )}
      {entry.overtimeSeconds > 0 && (
        <div className="mt-1 flex items-center gap-1 text-[11px] font-semibold text-[#9a4a0b]">
          <Flame className="h-3 w-3" />
          {formatHM(entry.overtimeSeconds)} de overtime{ot ? ` a $${rateOf(rule, company.trackVehicle ? entry.vehicle : null) * ot.multiplier}/h` : ''}
        </div>
      )}
      {detail && <div className="mt-2"><PayDetail entry={entry} rate={detail.rate} trackPaid={detail.trackPaid} /></div>}
      {note && (
        <div className="mt-1 flex items-center gap-1 text-[11px] text-ink-2">
          <FileText className="h-3 w-3 flex-shrink-0" />
          <span className="truncate">{note}</span>
        </div>
      )}
    </button>
  )
}

function EntryGrid({ period, company, onOpenEntry }: { readonly period: PayPeriodSummary; readonly company: Company; readonly onOpenEntry: (entry: PeriodEntry) => void }) {
  if (period.entries.length === 0) {
    return (
      <div className="px-3 py-4 text-center text-xs text-gray-400">
        {period.hasRunningEntry ? 'El turno en curso aparecerá aquí al detener el cronómetro' : 'Sin horas registradas en este periodo'}
      </div>
    )
  }
  return (
    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
      {period.entries.map(entry => (
        <EntryRow key={entry.id} entry={entry} rule={period.rule} company={company} onOpen={onOpenEntry} />
      ))}
    </div>
  )
}

// ── Semanas (lista) ───────────────────────────────────────────────────────────

interface PeriodCardProps {
  readonly period: PayPeriodSummary
  readonly company: Company
  readonly today: string
  readonly expanded: boolean
  readonly onToggle: () => void
  readonly onOpenEntry: (entry: PeriodEntry) => void
  readonly onPaymentChanged: () => void
}

function PeriodCard({ period, company, today, expanded, onToggle, onOpenEntry, onPaymentChanged }: PeriodCardProps) {
  const status = weekPayStatus(period, today)
  return (
    <div className={`rounded-xl overflow-hidden transition-all duration-200 ${expanded ? 'bg-white shadow-md ring-2 ring-brand' : 'bg-gray-50 shadow-sm ring-1 ring-gray-200'}`}>
      <button
        type="button"
        data-guide="week-open"
        onClick={onToggle}
        className="w-full flex items-center justify-between gap-2 p-3 sm:p-4 text-left hover:bg-ink/[0.04] transition-colors touch-manipulation"
      >
        <div className="flex items-center gap-2 min-w-0">
          {expanded ? <ChevronDown className="h-4 w-4 flex-shrink-0" /> : <ChevronRight className="h-4 w-4 flex-shrink-0" />}
          <div className="min-w-0">
            <div className="font-semibold text-sm sm:text-base text-ink flex items-center gap-1.5 flex-wrap">
              {formatKeyShort(period.start)} → {formatKeyShort(period.end)}
              {period.overtimeSeconds > 0 && (
                <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-[#fbecdd] text-[#9a4a0b] border border-[#f5c99f]">
                  <Flame className="h-2.5 w-2.5" />
                  OT {formatHM(period.overtimeSeconds)}
                </span>
              )}
              {period.hasRunningEntry && (
                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-700 border border-emerald-300">
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse" />
                  EN CURSO
                </span>
              )}
              <PayStatusPill status={status} words={periodWords(payFrequencyOf(company, period.start))} />
            </div>
            <div className="text-[11px] text-ink-2">
              {period.entries.length} {period.entries.length === 1 ? 'registro' : 'registros'}
            </div>
          </div>
        </div>
        <div className="text-right flex-shrink-0">
          <div className="font-semibold text-sm sm:text-base text-ink">{formatHM(period.totalSeconds)}</div>
          <div className="text-emerald-700 font-semibold text-sm">{money(period.totalPay)}</div>
        </div>
      </button>

      {expanded && (
        <div className="border-t bg-canvas p-2.5 space-y-2.5">
          <div className="flex items-center justify-between px-1">
            <span className="text-[12px] font-semibold text-ink">Detalle de horas</span>
            <WeeklyPdfButton companyId={company.id} date={period.start} label="Descargar PDF" />
          </div>
          <EntryGrid period={period} company={company} onOpenEntry={onOpenEntry} />
          <PayBreakdown period={period} vehicles={company.trackVehicle} />
          <WeekPaymentPanel company={company} period={period} onChanged={onPaymentChanged} />
        </div>
      )}
    </div>
  )
}

/** Pestaña "Semanas": las semanas de pago con sus turnos, de la más reciente a la más antigua y más al bajar */
export function PayWeeksList({ company, refreshTrigger = 0, onRefresh, initialFilter = 'all' }: PayWeeksProps & { readonly initialFilter?: PayFilter }) {
  const [filter, setFilter] = useState<PayFilter>(initialFilter)
  const pages = usePayPeriodPages(company.id, filter, PAGE_SIZE, refreshTrigger)
  const [expanded, setExpanded] = useState<string | null>(null)
  const [selectedEntry, setSelectedEntry] = useState<ModalEntry | null>(null)

  const { data, periods } = pages
  if (!data) {
    return pages.error
      ? <div className="py-8 text-center text-[13px] text-[#dc2626]">{pages.error}</div>
      : <Loading company={company} />
  }

  const today = getFloridaDateString()
  const frequency = payFrequencyOf(company, today)
  const words = periodWords(frequency)
  // Las cuentas son de todos los periodos, no solo de los que se ven
  const showFilter = data.owedCount > 0 || data.paidCount > 0
  const paymentChanged = () => { pages.reload(); onRefresh?.() }
  const filters: { value: PayFilter; label: string }[] = [
    { value: 'all', label: capitalize(words.all) },
    { value: 'owed', label: data.owedCount > 0 ? `Por cobrar (${data.owedCount})` : 'Por cobrar' },
    { value: 'paid', label: capitalize(words.paidPlural) },
  ]
  const emptyText = {
    all: `Aún no hay horas de ${company.name}. Inicia el cronómetro o agrega horas.`,
    owed: `¡Todo cobrado! No hay ${words.plural} pendientes de pago.`,
    paid: 'Todavía no marcas ningún periodo como pagado.',
  }[filter]

  let list: ReactNode
  if (periods === null) {
    // Llegando otro filtro
    list = pages.error
      ? <div className="py-6 text-center text-[13px] text-[#dc2626]">{pages.error}</div>
      : <div className="flex justify-center py-6"><Loader2 className="h-5 w-5 animate-spin text-ink-3" aria-label="Cargando" /></div>
  } else if (periods.length === 0) {
    list = <div className="py-6 text-center text-[13px] text-ink-2">{emptyText}</div>
  } else {
    list = (
      <div className="space-y-2">
        {periods.map(period => (
          <PeriodCard
            key={period.start}
            period={period}
            company={company}
            today={today}
            expanded={expanded === period.start}
            onToggle={() => setExpanded(prev => (prev === period.start ? null : period.start))}
            onOpenEntry={entry => setSelectedEntry(entry)}
            onPaymentChanged={paymentChanged}
          />
        ))}
        <LoadMore
          hasMore={pages.hasMore}
          loading={pages.loadingMore}
          failed={pages.moreFailed}
          count={periods.length}
          onLoadMore={pages.loadMore}
          label={`Ver ${words.plural} anteriores`}
        />
      </div>
    )
  }

  return (
    <section className="rounded-xl border border-ink/[0.09] bg-white p-3 sm:p-4 shadow-sm">
      <div className="flex items-center gap-2 mb-3 flex-wrap">
        <Clock className="h-4 w-4 text-ink-2" />
        <span className="text-[14px] font-semibold text-ink">{capitalize(words.plural)} de {company.name}</span>
        <span className="text-[11px] text-ink-2">({frequency === 'weekly' ? weekLabel(company.weekStartsOn).toLowerCase() : `pago ${words.adjective}`})</span>
      </div>
      {showFilter && (
        <div className="mb-3 space-y-2">
          <div className="grid grid-cols-3 gap-1 rounded-xl bg-ink/[0.06] p-1" role="tablist" aria-label="Filtrar periodos">
            {filters.map(f => (
              <button
                key={f.value}
                type="button"
                role="tab"
                aria-selected={filter === f.value}
                onClick={() => setFilter(f.value)}
                className={`rounded-lg py-1.5 text-[12px] font-semibold transition-all touch-manipulation ${filter === f.value ? 'bg-white text-ink shadow-sm' : 'text-ink-2 hover:text-ink'}`}
              >
                {f.label}
              </button>
            ))}
          </div>
          {filter === 'owed' && data.owedCount > 0 && (
            <div className="flex items-center justify-between rounded-lg bg-amber-50 px-3 py-2 text-[13px] text-amber-900">
              <span>Falta cobrar</span>
              <span className="font-bold tabular-nums">{money(data.owedTotal)}</span>
            </div>
          )}
          {filter !== 'paid' && (
            <MarkOlderPaid company={company} owed={data.owed} onChanged={paymentChanged} />
          )}
        </div>
      )}
      {list}

      {selectedEntry && (
        <EntryDetailModal
          entry={selectedEntry}
          hourlyRate={latestRate(company)}
          onClose={() => setSelectedEntry(null)}
          onUpdate={paymentChanged}
        />
      )}
    </section>
  )
}

// ── Periodo actual (al tocar la tarjeta de arriba) ───────────────────────────

interface CurrentPeriodSheetProps extends PayWeeksProps {
  /** Propinas en cash del periodo (aparte del pago) */
  readonly tips?: number
  readonly onClose: () => void
}

/** El periodo de pago actual: horas, pago y sus trabajos; tocar uno lo abre */
export function CurrentPeriodSheet({ company, refreshTrigger = 0, onRefresh, tips = 0, onClose }: CurrentPeriodSheetProps) {
  const today = getFloridaDateString()
  const { data, error, reload } = usePayPeriods(company, refreshTrigger, payPeriodOf(company, today).start)
  const [selectedEntry, setSelectedEntry] = useState<ModalEntry | null>(null)

  // Mientras se ve un trabajo la hoja se esconde; al cerrarlo se vuelve a ella
  if (selectedEntry) {
    return (
      <EntryDetailModal
        entry={selectedEntry}
        hourlyRate={latestRate(company)}
        onClose={() => setSelectedEntry(null)}
        onUpdate={() => (onRefresh ? onRefresh() : reload())}
      />
    )
  }

  const period = data?.current
  const range = period ?? payPeriodOf(company, today)
  const words = periodWords(payFrequencyOf(company, range.start))
  const noun = company.trackJobNumber ? 'trabajo' : 'turno'

  let body: ReactNode
  if (error) {
    body = <div className="py-8 text-center text-[13px] text-[#dc2626]">{error}</div>
  } else if (period) {
    const count = period.entries.length
    body = (
      <div className="space-y-4">
        <div className="flex items-end justify-between gap-3">
          <div>
            <div className="text-[30px] font-bold leading-tight tabular-nums text-ink">{formatHM(period.totalSeconds)}</div>
            <div className="text-[12px] text-ink-2">{count} {count === 1 ? noun : `${noun}s`}</div>
          </div>
          <WeeklyPdfButton companyId={company.id} date={period.start} />
        </div>
        <OvertimeMeter period={period} />
        <PayBreakdown period={period} vehicles={company.trackVehicle} />
        {tips > 0 && (
          <div className="flex items-center justify-between rounded-lg bg-emerald-50 px-3 py-2 text-[13px] text-emerald-900">
            <span>Propinas en cash (aparte del pago)</span>
            <span className="font-bold tabular-nums">{money(tips)}</span>
          </div>
        )}
        {period.hasRunningEntry && count > 0 && (
          <p className="text-[11px] text-ink-2">Hay un turno en curso: sus horas se suman al detener el cronómetro.</p>
        )}
        <EntryGrid period={period} company={company} onOpenEntry={setSelectedEntry} />
      </div>
    )
  } else {
    body = <div className="flex justify-center py-10"><Loader2 className="h-5 w-5 animate-spin text-ink-3" aria-label="Cargando" /></div>
  }

  return (
    <BottomSheet
      title={capitalize(words.current)}
      subtitle={`${company.name} · ${formatKeyShort(range.start)} → ${formatKeyShort(range.end)}`}
      onClose={onClose}
      wide
    >
      {body}
    </BottomSheet>
  )
}

// ── Resumen (gráfica de las últimas semanas) ──────────────────────────────────

function emptyPeriod(template: PayPeriodSummary, range: DateRange): PayPeriodSummary {
  return {
    ...template, start: range.start, end: range.end, entries: [],
    totalSeconds: 0, regularSeconds: 0, overtimeSeconds: 0,
    regularPay: 0, overtimePay: 0, extrasPay: 0, totalPay: 0, companyPaidTotal: 0, breakSeconds: 0, hasRunningEntry: false, payment: null,
  }
}

interface WeeksChartProps {
  readonly weeks: PayPeriodSummary[]
  readonly selected: string
  readonly currentStart: string
  readonly today: string
  readonly color: string
  readonly words: PeriodWords
  readonly onSelect: (start: string) => void
}

/** Punto bajo cada barra con el estado del pago de ese periodo */
function payDots(words: PeriodWords): Partial<Record<WeekPayState, { color: string; label: string }>> {
  return {
    paid: { color: 'bg-emerald-500', label: capitalize(words.paid) },
    owed: { color: 'bg-amber-400', label: 'Por cobrar' },
    short: { color: 'bg-red-500', label: 'Te deben' },
    over: { color: 'bg-blue-500', label: 'De más' },
  }
}

/** Rayado del color de la compañía: distingue el overtime con cualquier color */
function overtimeFill(color: string): string {
  return `repeating-linear-gradient(135deg, ${shownColor(color)} 0 4px, ${withAlpha(color, 0.45)} 4px 8px)`
}

// Horas por semana de pago (overtime apilado y rayado); tocar una barra la selecciona
function WeeksChart({ weeks, selected, currentStart, today, color, words, onSelect }: WeeksChartProps) {
  const states = weeks.map(w => weekPayStatus(w, today).state)
  const dots = payDots(words)
  const ot = overtimeRulesOf(weeks[weeks.length - 1].rule)
  const threshold = ot && weeks[weeks.length - 1].rule.payType === 'weekly_overtime' && isSingleWeek(weeks[weeks.length - 1]) ? ot.thresholdHours * 3600 : null
  const scale = Math.max(threshold ?? 40 * 3600, ...weeks.map(w => w.totalSeconds)) * 1.08

  return (
    <div>
      <div className="flex items-end gap-1.5 sm:gap-2" role="listbox" aria-label="Periodos de pago">
        {weeks.map((week, i) => {
          const isSelected = week.start === selected
          const regular = week.totalSeconds - week.overtimeSeconds
          const dot = dots[states[i]]
          return (
            <button
              key={week.start}
              type="button"
              role="option"
              aria-selected={isSelected}
              aria-label={`Periodo ${formatRange(week.start, week.end)}:${formatHM(week.totalSeconds)}, ${money(week.totalPay)}${dot ? `, ${dot.label.toLowerCase()}` : ''}`}
              onClick={() => onSelect(week.start)}
              className="group flex flex-1 flex-col items-center gap-1 touch-manipulation"
            >
              <span className={`text-[10px] font-semibold tabular-nums transition-opacity ${isSelected ? 'text-ink opacity-100' : 'text-ink-2 opacity-0 group-hover:opacity-100'}`}>
                {week.totalSeconds > 0 ? formatHMShort(week.totalSeconds) : '—'}
              </span>
              <div className={`relative flex h-32 w-full flex-col justify-end overflow-hidden rounded-lg transition-colors ${isSelected ? 'bg-ink/[0.07]' : 'bg-ink/[0.03] group-hover:bg-ink/[0.06]'}`}>
                {threshold && (
                  <div
                    className="pointer-events-none absolute inset-x-0 z-10 border-t border-dashed border-[#9a4a0b]/50"
                    style={{ bottom: `${(threshold / scale) * 100}%` }}
                  />
                )}
                <div
                  className="w-full rounded-t-md transition-[height] duration-500"
                  style={{ height: `${(week.overtimeSeconds / scale) * 100}%`, background: overtimeFill(color), opacity: isSelected ? 1 : 0.55 }}
                />
                <div
                  className="w-full transition-[height] duration-500"
                  style={{ height: `${(regular / scale) * 100}%`, backgroundColor: shownColor(color), opacity: isSelected ? 1 : 0.45, borderRadius: week.overtimeSeconds > 0 ? 0 : '6px 6px 0 0' }}
                />
              </div>
              <span className={`text-[10px] leading-tight whitespace-nowrap ${isSelected ? 'font-bold text-ink' : 'text-ink-3'}`}>
                {week.start === currentStart ? 'Actual' : formatKeyShort(week.start).split(' ').slice(1).join(' ')}
              </span>
              <span className={`h-1.5 w-1.5 rounded-full ${dot?.color ?? 'bg-transparent'}`} />
            </button>
          )
        })}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-ink-2">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: shownColor(color) }} />
          Horas regulares
        </span>
        {threshold && (
          <>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-sm" style={{ background: overtimeFill(color) }} />
              Overtime
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3 border-t border-dashed border-[#9a4a0b]" />
              Límite {ot?.thresholdHours} h
            </span>
          </>
        )}
        {Object.entries(dots).filter(([state]) => states.includes(state as WeekPayState)).map(([state, dot]) => (
          <span key={state} className="inline-flex items-center gap-1.5">
            <span className={`h-2 w-2 rounded-full ${dot.color}`} />
            {dot.label}
          </span>
        ))}
      </div>
    </div>
  )
}

/** Los últimos periodos según la frecuencia de pago (semanas, quincenas o meses), hasta el actual */
function chartRanges(company: Company, current: DateRange): DateRange[] {
  const ranges: DateRange[] = [current]
  while (ranges.length < CHART_WEEKS) ranges.unshift(previousPayPeriod(company, ranges[0]))
  return ranges
}

/** Pestaña "Resumen": las últimas semanas en una gráfica y el detalle de la elegida */
export function PayWeeksSummary({ company, refreshTrigger = 0, onRefresh }: PayWeeksProps) {
  // Solo los periodos de la gráfica: no hace falta bajar toda la historia
  const from = chartRanges(company, payPeriodOf(company, getFloridaDateString()))[0].start
  const { data, error, reload } = usePayPeriods(company, refreshTrigger, from)
  const [selected, setSelected] = useState<string | null>(null)
  const [showEntries, setShowEntries] = useState(false)
  const [selectedEntry, setSelectedEntry] = useState<ModalEntry | null>(null)
  // En el teléfono el detalle queda debajo de la gráfica: al tocar una barra se baja hasta él
  // (también si se toca otra vez la semana que ya está elegida)
  const detailRef = useRef<HTMLElement>(null)
  const [taps, setTaps] = useState(0)

  useEffect(() => {
    const detail = detailRef.current
    if (taps === 0 || !detail) return
    const box = detail.getBoundingClientRect()
    if (box.top < 0 || box.bottom > window.innerHeight) detail.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }, [taps])

  if (error) return <div className="py-8 text-center text-[13px] text-[#dc2626]">{error}</div>
  if (!data) return <Loading company={company} />

  const ranges = chartRanges(company, data.current)
  const weeks = ranges.map(range => {
    if (range.start === data.current.start) return data.current
    return data.periods.find(p => p.start === range.start) ?? emptyPeriod(data.current, range)
  })
  const week = weeks.find(w => w.start === selected) ?? data.current
  const worked = weeks.filter(w => w.totalSeconds > 0)
  const totalPay = weeks.reduce((sum, w) => sum + w.totalPay, 0)
  const average = worked.length > 0 ? worked.reduce((sum, w) => sum + w.totalSeconds, 0) / worked.length : 0
  const frequency = payFrequencyOf(company, data.current.start)
  const words = periodWords(frequency)

  return (
    <div className="space-y-4">
      <section className="rounded-xl border border-ink/[0.09] bg-white p-4 shadow-sm">
        <div className="flex items-start justify-between gap-3 mb-4">
          <div>
            <div className="text-[14px] font-semibold text-ink">{frequency === 'monthly' ? 'Últimos' : 'Últimas'} {CHART_WEEKS} {words.plural}</div>
            <div className="text-[11px] text-ink-2">Toca una barra para ver su detalle</div>
          </div>
          <div className="text-right">
            <div className="text-[15px] font-bold text-emerald-700 tabular-nums">{money(totalPay)}</div>
            <div className="text-[11px] text-ink-2">Promedio {formatHM(average)}/{frequency === 'weekly' ? 'sem' : words.noun}</div>
          </div>
        </div>
        <WeeksChart
          weeks={weeks}
          selected={week.start}
          currentStart={data.current.start}
          color={company.color}
          today={getFloridaDateString()}
          words={words}
          onSelect={start => { setSelected(start); setShowEntries(false); setTaps(t => t + 1) }}
        />
      </section>

      <section key={week.start} ref={detailRef} className="scroll-mt-20 rounded-xl border border-ink/[0.09] bg-white p-4 shadow-sm animate-fade-in">
        <div className="flex items-start justify-between gap-2">
          <div>
            <div className="flex flex-wrap items-center gap-1.5 text-[12px] font-medium uppercase tracking-wide text-ink-2">
              {week.start === data.current.start ? `${capitalize(words.noun)} actual` : 'Periodo de pago'}
              <PayStatusPill status={weekPayStatus(week, getFloridaDateString())} words={words} />
            </div>
            <div className="text-[13px] text-ink mt-0.5">
              {formatKeyShort(week.start)} → {formatKeyShort(week.end)}
            </div>
          </div>
          <WeeklyPdfButton companyId={company.id} date={week.start} />
        </div>
        <div className="mt-2 text-[30px] font-bold leading-tight text-ink tabular-nums">
          {formatHM(week.totalSeconds)}
        </div>
        <OvertimeMeter period={week} />
        <div className="mt-3">
          <PayBreakdown period={week} vehicles={company.trackVehicle} />
        </div>
        <div className="mt-3">
          <WeekPaymentPanel company={company} period={week} onChanged={() => { reload(); onRefresh?.() }} />
        </div>
        {week.hasRunningEntry && (
          <div className="mt-2 text-[11px] text-ink-2">
            Hay un turno en curso: sus horas se suman al detener el cronómetro.
          </div>
        )}
        {week.entries.length > 0 && (
          <div className="mt-3">
            <button
              type="button"
              onClick={() => setShowEntries(v => !v)}
              className="flex w-full items-center justify-between rounded-lg px-2 py-2 text-[13px] font-semibold text-ink hover:bg-ink/[0.05] transition-colors"
            >
              <span>{showEntries ? 'Ocultar' : 'Ver'} {week.entries.length} {week.entries.length === 1 ? 'turno' : 'turnos'}</span>
              {showEntries ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
            </button>
            {showEntries && (
              <div className="mt-2">
                <EntryGrid period={week} company={company} onOpenEntry={entry => setSelectedEntry(entry)} />
              </div>
            )}
          </div>
        )}
      </section>

      {/* Enviar por correo la semana elegida en la gráfica */}
      <WeeklyReportSender key={`report-${week.start}`} company={company} variant="card" date={week.start} refreshTrigger={refreshTrigger} />

      <ExportCard company={company} />

      {selectedEntry && (
        <EntryDetailModal
          entry={selectedEntry}
          hourlyRate={latestRate(company)}
          onClose={() => setSelectedEntry(null)}
          onUpdate={() => { reload(); onRefresh?.() }}
        />
      )}
    </div>
  )
}
