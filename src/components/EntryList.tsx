'use client'

import { useState } from 'react'
import {
  formatDuration,
  formatCurrency,
  HOURLY_RATE,
  formatTimeInFlorida,
  formatShortDateFlorida,
} from '@/lib/utils'
import {
  Clock, ChevronDown, ChevronRight, AlertTriangle, BadgeCheck,
  Pencil, Car, Wrench, FileText, Coffee,
} from 'lucide-react'
import type { ModalEntry } from './EntryDetailModal'
// La ventana se baja aparte: se abre al tocar un turno
import { EntryDetailModal } from './lazy'
import { useCompanies } from '@/hooks/useCompanies'
import { TripBadge } from './TripSection'
import { PayDetail, payDetailOf } from './PayDetail'
import { JobNumber } from './JobNumber'

interface Entry {
  id: string
  startTime: string
  endTime: string | null
  duration: number | null
  /** Break sin pago ya descontado de `duration` */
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
  /** Driving time y propina que paga la compañía, y lo pagado según su reporte */
  driveHours?: number | null
  drivePay?: number | null
  gratuity?: number | null
  guaranteePay?: number | null
  paidLines?: unknown
  /** Propina (aparte del pago de la compañía) */
  tip?: number | null
  correctionPending?: boolean
  correctionNote?: string | null
  correctionResolved?: boolean
  correctionResolvedNote?: string | null
  tripFrom?: string | null
  tripTo?: string | null
  tripMiles?: number | null
  tripMinutes?: number | null
  tripRoundTrip?: boolean | null
  tripPhotoCount?: number | null
}

interface EntryListProps {
  readonly entries: Entry[]
  readonly title?: string
  readonly onDelete?: () => void
  readonly onUpdate?: () => void
  readonly showDate?: boolean
  readonly hourlyRate?: number
  /** Mostrar la compañía de cada trabajo (listas que mezclan compañías) */
  readonly showCompany?: boolean
  /** Mostrar lo que pagó la empresa (solo compañías que lo registran) */
  readonly showCompanyPaid?: boolean
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function getCalculatedAmount(entry: Entry, hourlyRate: number): number {
  return entry.calculatedAmount ?? ((entry.duration ?? 0) / 3600) * hourlyRate
}

// Todas las tarjetas llevan borde negro; el estado se distingue por el fondo
// y por el badge de corrección.
function cardAccentClass(entry: Entry): string {
  if (entry.correctionPending && !entry.correctionResolved) {
    return 'border-black bg-orange-50/60'
  }
  if (entry.correctionResolved) return 'border-black bg-blue-50/50'
  return 'border-black bg-white'
}

function serviceLabel(serviceType?: string | null): string {
  if (serviceType === 'point-to-point') return 'P2P'
  return 'Hourly'
}

// ── Card sub-components ───────────────────────────────────────────────────────

function StatusPill({ entry }: { readonly entry: Entry }) {
  if (entry.correctionPending && !entry.correctionResolved) {
    return (
      <span className="inline-flex flex-shrink-0 items-center gap-0.5 rounded-full border border-orange-300 bg-orange-100 px-1.5 py-0.5 text-[10px] font-bold text-orange-700">
        <AlertTriangle className="h-2.5 w-2.5" />
        CORRECCIÓN
      </span>
    )
  }
  if (entry.correctionResolved) {
    return (
      <span className="inline-flex flex-shrink-0 items-center gap-0.5 rounded-full border border-blue-300 bg-blue-100 px-1.5 py-0.5 text-[10px] font-bold text-blue-700">
        <BadgeCheck className="h-2.5 w-2.5" />
        CORREGIDO
      </span>
    )
  }
  return null
}

function EntryChips({ entry, showCompany }: { readonly entry: Entry; readonly showCompany: boolean }) {
  const chip = 'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium'
  const companies = useCompanies()
  const company = showCompany ? companies?.find(c => c.id === entry.companyId) : undefined
  return (
    <div className="mt-2 flex flex-wrap items-center gap-1.5">
      {entry.jobNumber && (
        <span className="inline-flex max-w-full rounded-full bg-brand px-3 py-1 text-white">
          <JobNumber value={entry.jobNumber} />
        </span>
      )}
      {company && (
        <span className={`${chip} font-semibold text-white`} style={{ backgroundColor: company.color }}>
          {company.name}
        </span>
      )}
      {entry.duration !== null && (
        <span className={`${chip} bg-ink/[0.06] text-ink`}>
          <Clock className="h-2.5 w-2.5" />
          {formatDuration(entry.duration)}
        </span>
      )}
      {!!entry.breakSeconds && (
        <span className={`${chip} bg-ink/[0.06] text-ink-2`}>
          <Coffee className="h-2.5 w-2.5" />
          −{Math.round(entry.breakSeconds / 60)} min break
        </span>
      )}
      {entry.vehicle && (
        <span className={`${chip} bg-ink/[0.06] capitalize text-ink-2`}>
          <Car className="h-2.5 w-2.5" />
          {entry.vehicle}
        </span>
      )}
      {entry.serviceType && (
        <span className={`${chip} bg-ink/[0.06] text-ink-2`}>
          <Wrench className="h-2.5 w-2.5" />
          {serviceLabel(entry.serviceType)}
        </span>
      )}
      <TripBadge trip={entry} className={`${chip} bg-ink/[0.06] text-ink`} />
      {(entry.tip ?? 0) > 0 && (
        <span className={`${chip} bg-emerald-50 font-semibold text-emerald-700`}>
          🎉 +{formatCurrency(entry.tip ?? 0)} propina
        </span>
      )}
    </div>
  )
}

function EntryAmounts({ entry, hourlyRate, showPaid }: { readonly entry: Entry; readonly hourlyRate: number; readonly showPaid: boolean }) {
  const companies = useCompanies()
  const calc = getCalculatedAmount(entry, hourlyRate)
  // Compañías que pagan con desglose: el mismo esquema de su reporte de pago
  const detail = payDetailOf(entry, companies, hourlyRate)
  if (detail) return <div className="mt-2.5"><PayDetail entry={entry} rate={detail.rate} trackPaid={detail.trackPaid} /></div>
  if (!showPaid) {
    return (
      <div className="mt-2.5 rounded-lg bg-ink/[0.03] px-2.5 py-1.5">
        <div className="text-[10px] uppercase tracking-wide text-ink-3">Ganado</div>
        <div className="text-[15px] font-bold text-emerald-700">{formatCurrency(calc)}</div>
      </div>
    )
  }
  const companyPaid = entry.companyPaid ?? entry.paidAmount ?? null
  const diff = companyPaid === null ? null : companyPaid - calc

  let diffNode: React.ReactNode = null
  if (diff !== null && diff !== 0) {
    diffNode = (
      <div className={`text-[11px] font-semibold ${diff > 0 ? 'text-emerald-600' : 'text-red-500'}`}>
        {diff > 0 ? '▲' : '▼'} {formatCurrency(Math.abs(diff))}
      </div>
    )
  }

  return (
    <div className="mt-2.5 grid grid-cols-2 divide-x divide-ink/[0.08] overflow-hidden rounded-lg bg-ink/[0.03]">
      <div className="px-2.5 py-1.5">
        <div className="text-[10px] uppercase tracking-wide text-ink-3">Calculado</div>
        <div className="text-[15px] font-bold text-ink">{formatCurrency(calc)}</div>
      </div>
      <div className="px-2.5 py-1.5">
        <div className="text-[10px] uppercase tracking-wide text-ink-3">Pagado empresa</div>
        {companyPaid === null ? (
          <div className="text-[15px] font-medium text-ink-4">—</div>
        ) : (
          <>
            <div className="text-[15px] font-bold text-emerald-700">{formatCurrency(companyPaid)}</div>
            {diffNode}
          </>
        )}
      </div>
    </div>
  )
}

interface EntryCardProps {
  readonly entry: Entry
  readonly hourlyRate: number
  readonly showDate: boolean
  readonly showCompany: boolean
  readonly showCompanyPaid: boolean
  readonly onOpen: (entry: Entry, startEditing: boolean) => void
}

function EntryCard({ entry, hourlyRate, showDate, showCompany, showCompanyPaid, onOpen }: EntryCardProps) {
  const isRunning = entry.endTime === null || entry.duration === null

  const header = (
    <div className="flex items-start justify-between gap-2">
      <div className="min-w-0">
        {showDate && (
          <div className="text-[11px] font-semibold uppercase tracking-wide text-ink-3">
            {formatShortDateFlorida(entry.date)}
          </div>
        )}
        <div className="mt-0.5 font-mono text-[15px] font-semibold text-ink">
          {formatTimeInFlorida(entry.startTime)}
          <span className="mx-1.5 text-ink-4">→</span>
          {entry.endTime
            ? formatTimeInFlorida(entry.endTime)
            : <span className="animate-pulse text-ink-2">En curso</span>}
        </div>
      </div>
      <StatusPill entry={entry} />
    </div>
  )

  // Entrada en curso: se muestra igual pero no se puede abrir (aún no tiene fin)
  if (isRunning) {
    return (
      <div className="h-full rounded-xl border border-dashed border-black bg-white px-3.5 py-3 shadow-sm">
        {header}
        <div className="mt-2 text-[12px] text-ink-3">
          Detén el cronómetro para poder editar este trabajo
        </div>
      </div>
    )
  }

  return (
    <div className={`flex h-full flex-col overflow-hidden rounded-xl border shadow-sm transition-shadow hover:shadow-md ${cardAccentClass(entry)}`}>
      <button
        type="button"
        onClick={() => onOpen(entry, false)}
        aria-label={`Ver detalle del trabajo${entry.jobNumber ? ` #${entry.jobNumber}` : ''}`}
        className="w-full flex-1 px-3.5 py-3 text-left transition-colors touch-manipulation hover:bg-ink/[0.02] active:scale-[0.99] active:bg-ink/[0.05]"
      >
        {header}
        <EntryChips entry={entry} showCompany={showCompany} />
        <EntryAmounts entry={entry} hourlyRate={hourlyRate} showPaid={showCompanyPaid} />
      </button>

      <div className="flex items-center justify-between gap-2 border-t border-ink/[0.15] px-3.5 py-2">
        {entry.observation ? (
          <span className="flex min-w-0 items-center gap-1 text-[11px] text-ink-2">
            <FileText className="h-3 w-3 flex-shrink-0" />
            <span className="truncate">{entry.observation}</span>
          </span>
        ) : (
          <span className="text-[11px] text-ink-4">Toca la tarjeta para ver el detalle</span>
        )}
        <button
          type="button"
          onClick={() => onOpen(entry, true)}
          data-guide={showCompanyPaid ? 'entry-edit' : undefined}
          className="flex min-h-[36px] flex-shrink-0 items-center gap-1 rounded-lg bg-brand px-3.5 py-1.5 text-[12px] font-semibold text-white transition-colors touch-manipulation hover:bg-brand-dark active:scale-95"
        >
          <Pencil className="h-3 w-3" />
          Editar
        </button>
      </div>
    </div>
  )
}

// ── Lista ─────────────────────────────────────────────────────────────────────

export function EntryList({
  entries,
  title = 'Entradas de Hoy',
  onDelete,
  onUpdate,
  showDate = false,
  hourlyRate = HOURLY_RATE,
  showCompany = false,
  showCompanyPaid = true,
}: Readonly<EntryListProps>) {
  // Las tarjetas se ven de entrada; el encabezado permite plegarlas.
  const [isExpanded, setIsExpanded] = useState(true)
  const [selectedEntry, setSelectedEntry] = useState<Entry | null>(null)
  const [openInEditMode, setOpenInEditMode] = useState(false)

  // Refresca la vista del padre tras guardar o borrar desde el modal.
  const handleRefresh = () => {
    if (onUpdate) onUpdate()
    else onDelete?.()
  }

  const handleOpen = (entry: Entry, startEditing: boolean) => {
    setOpenInEditMode(startEditing)
    setSelectedEntry(entry)
  }

  if (entries.length === 0) {
    return (
      <div className="rounded-xl border border-ink/[0.09] bg-white px-4 py-8 text-center">
        <Clock className="mx-auto mb-2 h-8 w-8 text-ink/[0.2]" />
        <p className="text-[14px] text-ink-2">{title}</p>
        <p className="mt-1 text-[13px] text-ink/[0.4]">No hay entradas registradas</p>
      </div>
    )
  }

  const totalDuration = entries.reduce((sum, e) => sum + (e.duration || 0), 0)
  const totalAmount = entries.reduce((sum, e) => sum + getCalculatedAmount(e, hourlyRate), 0)

  return (
    <>
      <div className={`overflow-hidden rounded-xl transition-all duration-200 ${isExpanded ? 'bg-white shadow-md ring-2 ring-emerald-400' : 'bg-gray-50 shadow-sm ring-1 ring-gray-200'}`}>
        <button
          type="button"
          className={`flex w-full items-center justify-between border-b border-ink/[0.09] px-4 py-3 transition-colors touch-manipulation ${isExpanded ? 'bg-emerald-50 hover:bg-emerald-50' : 'hover:bg-gray-100'}`}
          onClick={() => setIsExpanded(!isExpanded)}
        >
          <div className="flex items-center gap-2">
            {isExpanded ? (
              <ChevronDown className="h-4 w-4 text-ink-2" />
            ) : (
              <ChevronRight className="h-4 w-4 text-ink-2" />
            )}
            <Clock className="h-3.5 w-3.5 text-ink-2" />
            <span className="text-[14px] font-medium text-ink">{title}</span>
            <span className="rounded-md bg-ink/[0.08] px-1.5 py-0.5 font-mono text-[11px] text-ink">
              {entries.length}
            </span>
          </div>
          {!isExpanded && (
            <div className="flex items-center gap-2 text-[13px] text-ink-2">
              <span className="font-mono">{formatDuration(totalDuration)}</span>
              <span>·</span>
              <span>{formatCurrency(totalAmount)}</span>
            </div>
          )}
        </button>

        {isExpanded && (
          <div className="grid grid-cols-1 gap-2.5 bg-canvas p-2.5 sm:grid-cols-2">
            {entries.map((entry) => (
              <EntryCard
                key={entry.id}
                entry={entry}
                hourlyRate={hourlyRate}
                showDate={showDate}
                showCompany={showCompany}
                showCompanyPaid={showCompanyPaid}
                onOpen={handleOpen}
              />
            ))}
          </div>
        )}
      </div>

      {selectedEntry && (
        <EntryDetailModal
          entry={selectedEntry as ModalEntry}
          hourlyRate={hourlyRate}
          startInEditMode={openInEditMode}
          onClose={() => setSelectedEntry(null)}
          onUpdate={handleRefresh}
        />
      )}
    </>
  )
}
