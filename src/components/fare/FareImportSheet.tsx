'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { Check, Clock, Info, Link2, Loader2, Pencil, Plus, ScanText, Share2, TriangleAlert } from 'lucide-react'
import {
  applyPlan, chargeShares, driverShareLines, EXTRA_STOPS_LABEL, FARE_LIMITS, fareExtraOf, fareRefunds, isBaseCharge, isStopCharge, percentLabel, round2, splitDriverPay, sumAmounts, type FareCharge,
} from '@/lib/fare-share'
import { formatKeyLong, formatTime12 } from '@/lib/report-format'
import { floridaShiftToUTC, formatCurrency, getFloridaDateString } from '@/lib/utils'
import { useNow } from '@/hooks/useNow'
import type { PayCompany } from '@/lib/pay-companies'
import type { PaymentJob } from '@/lib/payment-jobs'
import { BottomSheet } from '../ui/BottomSheet'
import { TimeField } from '../TimeField'
import { PAY_ACCENT } from '../payment/shared'
import {
  ErrorBox, ghostButton, inputClass, labelClass, ManualEntryButton, Notice, PhotoPicker, primaryButton, Reading, Segmented, sendImages, sendJson,
} from './shared'
import { ChargeLinesInput, chargeDraftsOf, chargesOf, TripDetailsFields, type ChargeDraft } from './FareFields'

// Subir un trabajo de una compañía de % del viaje: se elige la captura (o dos
// si el trabajo no cabe en una), la IA la lee, se revisa lo que te toca y se
// guarda. La captura también puede llegar compartida desde la app del trabajo
// (menú «Compartir» del teléfono): entonces se lee sola al abrir. También sirve
// para escribirlo a mano o corregir la tarifa después.

interface JobReading {
  jobNumber: string | null
  date: string | null
  start: string | null
  end: string | null
  passenger: string | null
  pickup: string | null
  dropoff: string | null
  requirements: string | null
  charges: FareCharge[]
  collect: boolean | null
  billing: string | null
  account: string | null
  serviceType: string | null
  vehicle: string | null
}

interface Match { job: PaymentJob; by: 'number' | 'time' }

interface Draft {
  /** Trabajo que ya tienes y al que va la tarifa */
  existing: { job: PaymentJob; by: 'number' | 'time' | 'edit' } | null
  date: string
  start: string
  end: string
  /** Las horas las propuso la app (nadie las escribió) */
  timesGuessed: boolean
  jobNumber: string
  charges: ChargeDraft[]
  byDriver: boolean
  passenger: string
  pickup: string
  dropoff: string
  requirements: string
  account: string
  billing: string
  serviceType: string
  vehicle: string
  collect: boolean | null
  /** Propina en cash del cliente (cuenta como ganancia) */
  tip: string
}

type Step = { kind: 'pick' } | { kind: 'reading' } | { kind: 'review'; fromReading: boolean }

/** "13:00" + 60 min */
function plusHour(time: string): string {
  const [h, m] = time.split(':').map(Number)
  return `${String((h + 1) % 24).padStart(2, '0')}:${String(m).padStart(2, '0')}`
}

/** Minutos entre dos horas "HH:MM" del reloj (la vuelta más corta) */
function minutesApart(a: string, b: string): number {
  const minutes = (time: string) => {
    const [h, m] = time.split(':').map(Number)
    return h * 60 + m
  }
  const diff = Math.abs(minutes(a) - minutes(b))
  return Math.min(diff, 1440 - diff)
}

/** "HH:MM" de un instante en Florida */
function floridaTime(iso: string): string {
  return new Intl.DateTimeFormat('en-GB', { timeZone: 'America/New_York', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(iso))
}

/**
 * Sin hora: empieza ahora (la hora del teléfono) y la salida queda una hora
 * después, hasta que se toque «Terminar trabajo». Se ve y se puede cambiar.
 */
function defaultTimes(): { start: string; end: string } {
  const start = floridaTime(new Date().toISOString())
  return { start, end: plusHour(start) }
}

function emptyDraft(): Draft {
  return {
    existing: null, date: getFloridaDateString(), ...defaultTimes(), timesGuessed: true, jobNumber: '',
    charges: chargeDraftsOf([]), byDriver: false,
    passenger: '', pickup: '', dropoff: '', requirements: '', account: '', billing: '', serviceType: '', vehicle: '', collect: null, tip: '',
  }
}

/** La propina que ya tenía el trabajo, para el campo */
const tipText = (job: PaymentJob | undefined): string => (job && job.tip > 0 ? String(job.tip) : '')

/** Lo que ya tiene un trabajo (para corregir su tarifa) */
function draftOfJob(job: PaymentJob): Draft {
  const fare = job.fare
  return {
    ...emptyDraft(),
    existing: { job, by: 'edit' },
    date: job.date,
    start: floridaTime(job.startTime),
    end: floridaTime(job.endTime),
    timesGuessed: false,
    jobNumber: job.jobNumber ?? '',
    charges: chargeDraftsOf(fare?.charges ?? []),
    byDriver: fare?.byDriver ?? false,
    passenger: fare?.passenger ?? '',
    pickup: job.tripFrom ?? '',
    dropoff: job.tripTo ?? '',
    requirements: fare?.requirements ?? '',
    account: fare?.account ?? '',
    billing: fare?.billing ?? '',
    serviceType: fare?.serviceType ?? '',
    vehicle: job.vehicle ?? '',
    collect: fare?.collect ?? null,
    tip: tipText(job),
  }
}

/** Tolls, parking o misceláneos que ya tenía el trabajo y la captura no trae: se conservan */
function keptExtras(job: PaymentJob | undefined, read: readonly FareCharge[]): FareCharge[] {
  const inReading = new Set(read.map(c => fareExtraOf(c.label)).filter(Boolean))
  return (job?.fare?.charges ?? []).filter(c => {
    const extra = fareExtraOf(c.label)
    return extra !== null && !inReading.has(extra)
  })
}

/** Lo que se ve mientras la IA lee (de las compartidas se leen las primeras) */
function readingText(reading: number, shared: number): string {
  if (shared > reading) return `Leyendo las primeras ${reading} de ${shared} capturas…`
  return reading > 1 ? 'Leyendo las capturas…' : 'Leyendo la captura…'
}

function draftOfReading(reading: JobReading, match: Match | null, forJob: PaymentJob | undefined): Draft {
  // La captura no trae la hora: se propone una que se puede cambiar
  const fallback = defaultTimes()
  const charges = [...reading.charges, ...keptExtras(forJob ?? match?.job, reading.charges)]
  return {
    existing: forJob ? { job: forJob, by: 'edit' } : match,
    date: reading.date ?? getFloridaDateString(),
    start: reading.start ?? fallback.start,
    end: reading.end ?? (reading.start ? plusHour(reading.start) : fallback.end),
    timesGuessed: !reading.start,
    jobNumber: reading.jobNumber ?? forJob?.jobNumber ?? '',
    charges: chargeDraftsOf(charges),
    byDriver: forJob?.fare?.byDriver ?? false,
    passenger: reading.passenger ?? '',
    pickup: reading.pickup ?? '',
    dropoff: reading.dropoff ?? '',
    requirements: reading.requirements ?? '',
    account: reading.account ?? '',
    billing: reading.billing ?? '',
    serviceType: reading.serviceType ?? '',
    vehicle: reading.vehicle ?? '',
    collect: reading.collect,
    tip: tipText(forJob ?? match?.job),
  }
}

// ── Lo que te toca ────────────────────────────────────────────────────────────

function PayHero({ company, charges, byDriver }: { readonly company: PayCompany; readonly charges: FareCharge[]; readonly byDriver: boolean }) {
  const fare = company.fare
  if (!fare) return null
  // Con el parking garantizado de la compañía, como lo guarda el servidor
  const mine = applyPlan(charges, fare.plan, fare.parkingFloor)
  const parking = mine.lines.find(line => line.floor !== undefined)
  // Los Extra Stops del viaje (si los hubo): su % de lo que cobraron por ellos
  const stopLines = mine.lines.filter(line => isStopCharge(line.label))
  const stops = stopLines.length > 0 ? { percent: stopLines[0].percent, amount: sumAmounts(stopLines) } : null
  // Dueño con chofer: lo que le pone él a su chofer (y lo que la compañía le paga directo)
  const driver = byDriver && fare.role === 'owner' && fare.hasDriver
    ? splitDriverPay(driverShareLines(charges, fare.driverPlan), fare.companyPaysExtras)
    : null
  // Chofer de un dueño: de quién viene lo suyo
  const hired = fare.role === 'hired' && fare.companyPaysExtras ? splitDriverPay(mine.lines.map(l => ({ label: l.label, amount: l.share })), true) : null
  const refunds = fareRefunds(charges, null, fare.plan, fare.parkingFloor)
  const refunded = round2(refunds.tolls + refunds.parking + refunds.misc)
  return (
    <div className="rounded-2xl bg-emerald-600/[0.07] p-4">
      <div className="text-[11px] font-semibold uppercase tracking-wide text-emerald-600">{fare.role === 'owner' ? 'Te pagan' : 'Te toca'}</div>
      <div className="mt-1 text-[34px] font-bold leading-none tabular-nums text-emerald-600">{formatCurrency(mine.total)}</div>
      {mine.base > 0 && (
        <div className="mt-2 text-[12px] text-ink-2 tabular-nums">{percentLabel(mine.basePercent)} del Flat Rate de {formatCurrency(mine.base)}</div>
      )}
      {stops && (
        <div className="mt-1 text-[12px] text-ink-2 tabular-nums">Más {percentLabel(stops.percent)} de {formatCurrency(stops.amount)} de Extra Stops</div>
      )}
      {refunded > 0 && (
        <div className="mt-1 text-[12px] text-ink-2 tabular-nums">
          Incluye {formatCurrency(refunded)} de tolls, parking o misceláneos que te devuelven (no es ganancia)
        </div>
      )}
      {parking?.floor !== undefined && (
        <div className="mt-1 text-[12px] font-semibold text-emerald-700 tabular-nums">
          Parking garantizado: pagaste {formatCurrency(parking.amount)} y {company.name} paga mínimo {formatCurrency(parking.floor)}
        </div>
      )}
      {driver && (
        <div className="mt-3 border-t border-emerald-600/[0.15] pt-3 text-[12px]">
          <div className="grid grid-cols-2 gap-2">
            <div>
              <div className="text-ink-2">Le pagas a tu chofer</div>
              <div className="text-[16px] font-bold tabular-nums text-ink">{formatCurrency(driver.fromOwner)}</div>
            </div>
            <div>
              <div className="text-ink-2">Te queda</div>
              <div className="text-[16px] font-bold tabular-nums text-ink">{formatCurrency(round2(mine.total - driver.fromOwner))}</div>
            </div>
          </div>
          {driver.fromCompany > 0 && (
            <p className="mt-2 text-ink-2 tabular-nums">{company.name} le paga a él {formatCurrency(driver.fromCompany)} directo (propina, gasolina, peajes).</p>
          )}
        </div>
      )}
      {hired && hired.fromCompany > 0 && (
        <div className="mt-3 grid grid-cols-2 gap-2 border-t border-emerald-600/[0.15] pt-3 text-[12px]">
          <div>
            <div className="text-ink-2">Te paga el dueño</div>
            <div className="text-[16px] font-bold tabular-nums text-ink">{formatCurrency(hired.fromOwner)}</div>
          </div>
          <div>
            <div className="truncate text-ink-2">Te paga {company.name}</div>
            <div className="text-[16px] font-bold tabular-nums text-ink">{formatCurrency(hired.fromCompany)}</div>
          </div>
        </div>
      )}
    </div>
  )
}

// ── Tarifa por líneas ─────────────────────────────────────────────────────────

function ChargesEditor({ company, lines, onChange }: { readonly company: PayCompany; readonly lines: ChargeDraft[]; readonly onChange: (lines: ChargeDraft[]) => void }) {
  // Sin tarifa leída (a mano) se empieza escribiendo y sigue abierto hasta "Listo"
  const [editing, setEditing] = useState(() => !chargesOf(lines)?.length)
  // Con «+ Extra Stops» el editor se abre con el cursor en su monto
  const [focusLast, setFocusLast] = useState<'amount' | null>(null)
  const charges = chargesOf(lines)
  const rows = charges && company.fare ? chargeShares(charges, company.fare.plan, company.fare.parkingFloor) : null
  const showEditor = editing || !charges || charges.length === 0
  // Lo tuyo sale del Flat Rate: sin él solo cuentan tolls, parking y misceláneos
  const noBase = Boolean(charges && charges.length > 0 && !charges.some(c => isBaseCharge(c.label)))
  // Solo algunos viajes tienen Extra Stops: se agregan con un toque, sin abrir antes el editor
  const canAddStops = lines.length < FARE_LIMITS.lines && !lines.some(line => isStopCharge(line.label))
  const addStops = () => {
    onChange([...lines, { label: EXTRA_STOPS_LABEL, amount: '' }])
    setFocusLast('amount')
    setEditing(true)
  }

  return (
    <section className="space-y-2">
      <div className="flex items-center justify-between">
        <h3 className="text-[13px] font-semibold text-ink">Tarifa del viaje</h3>
        {!showEditor && (
          <div className="flex items-center gap-1">
            {canAddStops && (
              <button type="button" onClick={addStops} className="flex items-center gap-1 rounded-lg px-2 py-1 text-[12px] font-semibold hover:bg-brand/[0.06]" style={{ color: PAY_ACCENT }}>
                <Plus className="h-3.5 w-3.5" /> Extra Stops
              </button>
            )}
            <button type="button" onClick={() => setEditing(true)} className="flex items-center gap-1 rounded-lg px-2 py-1 text-[12px] font-semibold hover:bg-brand/[0.06]" style={{ color: PAY_ACCENT }}>
              <Pencil className="h-3.5 w-3.5" /> Corregir
            </button>
          </div>
        )}
      </div>

      {showEditor ? (
        <ChargeLinesInput
          lines={lines}
          onChange={onChange}
          focusLast={focusLast}
          action={charges && charges.length > 0 && (
            <button type="button" onClick={() => setEditing(false)} className="rounded-lg bg-brand px-3 py-1.5 text-[12px] font-semibold text-white">Listo</button>
          )}
        />
      ) : rows && (
        <div className="divide-y divide-ink/[0.08] rounded-xl border border-ink/[0.09]">
          {rows.map((line, i) => (
            <div key={i} className="flex items-center gap-3 px-3 py-2.5">
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[14px] text-ink">{line.label}</span>
                <span className="block text-[12px] tabular-nums text-ink-2">{formatCurrency(line.amount)}</span>
              </span>
              {line.percent === null || line.share === null ? (
                <span className="flex-shrink-0 text-[11px] text-ink-3">ya va en el Flat Rate</span>
              ) : (
                <span className="flex-shrink-0 text-right">
                  <span className="block text-[14px] font-semibold tabular-nums text-ink">{formatCurrency(line.share)}</span>
                  <span className={`block text-[11px] tabular-nums ${line.floor === undefined ? 'text-ink-3' : 'font-semibold text-emerald-700'}`}>
                    {line.floor === undefined ? percentLabel(line.percent) : `mínimo ${formatCurrency(line.floor)}`}
                  </span>
                </span>
              )}
            </div>
          ))}
        </div>
      )}
      {noBase && (
        <Notice tone="warn" icon={<TriangleAlert className="h-4 w-4" />}>
          Falta el Flat Rate: lo tuyo sale de él. Sin él solo cuentan tolls, parking y misceláneos.
        </Notice>
      )}
    </section>
  )
}

// ── Hoja ──────────────────────────────────────────────────────────────────────

/** Compartir con Meditron (share_target) funciona con la app instalada en Android */
function canShareToApp(): boolean {
  if (typeof window === 'undefined') return false
  return /Android/i.test(navigator.userAgent) && window.matchMedia('(display-mode: standalone)').matches
}

interface FareImportSheetProps {
  readonly company: PayCompany
  /** Trabajo que ya tienes: se le sube la captura o se corrige su tarifa */
  readonly job?: PaymentJob
  /** Empezar escribiendo a mano (o corrigiendo la tarifa del trabajo) */
  readonly startManual?: boolean
  /** Se abre encima de la hoja del trabajo */
  readonly stacked?: boolean
  /** Capturas que ya llegaron (compartidas desde otra app): se leen solas al abrir */
  readonly initialFiles?: readonly File[]
  readonly onClose: () => void
  readonly onSaved: (job: PaymentJob, message: string) => void
}

export function FareImportSheet({ company, job, startManual = false, stacked = false, initialFiles, onClose, onSaved }: FareImportSheetProps) {
  const fare = company.fare
  const shared = initialFiles?.slice(0, FARE_LIMITS.images) ?? []
  // Se abrió por «Compartir» pero la captura no llegó: se elige aquí
  const sharedMissing = initialFiles !== undefined && initialFiles.length === 0
  const [shareHint] = useState(canShareToApp)
  const [step, setStep] = useState<Step>(() => {
    if (startManual) return { kind: 'review', fromReading: false }
    return shared.length > 0 ? { kind: 'reading' } : { kind: 'pick' }
  })
  const [files, setFiles] = useState<File[]>(() => [...shared])
  // Cuántas se compartieron (para «las primeras 3 de 5»); 0 al elegir otras en la hoja
  const [sharedTotal, setSharedTotal] = useState(initialFiles?.length ?? 0)
  const [draft, setDraft] = useState<Draft>(() => (job ? draftOfJob(job) : emptyDraft()))
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const set = (patch: Partial<Draft>) => setDraft(d => ({ ...d, ...patch }))

  const charges = useMemo(() => chargesOf(draft.charges), [draft.charges])
  const withDriver = fare?.role === 'owner' && fare.hasDriver
  const isNew = draft.existing === null
  const timesOk = !isNew || (draft.date && draft.start && draft.end)
  // La hora del teléfono: el trabajo puede empezar ahora, y si la salida todavía no llega queda en curso
  const now = useNow(10_000)
  const today = getFloridaDateString()
  const nowTime = floridaTime(new Date(now).toISOString())
  const shift = isNew && draft.date && draft.start && draft.end ? floridaShiftToUTC(draft.date, draft.start, draft.end) : null
  const endLater = shift !== null && shift.end.getTime() > now
  const canSave = Boolean(charges && charges.length > 0 && timesOk && !saving)

  /** La IA lee las capturas y lo leído queda para revisar (si falla, se vuelve a elegir) */
  const readImages = async (chosen: readonly File[]) => {
    const result = await sendImages<{ reading: JobReading; match: Match | null }>('/api/fare/read-job', 'images', chosen, { companyId: company.id })
    if (!result.ok) {
      setError(result.error)
      setStep({ kind: 'pick' })
      return
    }
    setDraft(draftOfReading(result.data.reading, result.data.match, job))
    setStep({ kind: 'review', fromReading: true })
  }

  const read = async (chosen: File[]) => {
    setFiles(chosen)
    setSharedTotal(0)
    if (chosen.length === 0) return
    setStep({ kind: 'reading' })
    setError(null)
    await readImages(chosen)
  }

  // Las compartidas se leen solas, una sola vez (la hoja ya abrió en «Leyendo…»).
  // Las que se eligen después en la hoja las lee `read`.
  const sharedRead = useRef(false)
  useEffect(() => {
    if (sharedRead.current || shared.length === 0 || startManual) return
    sharedRead.current = true
    void readImages(shared)
  })

  const save = async () => {
    if (!charges || !canSave) return
    setSaving(true)
    setError(null)
    const body = {
      companyId: company.id,
      existingId: draft.existing?.job.id ?? null,
      ...(isNew ? { date: draft.date, start: draft.start, end: draft.end } : {}),
      jobNumber: draft.jobNumber,
      charges,
      byDriver: withDriver ? draft.byDriver : false,
      passenger: draft.passenger,
      pickup: draft.pickup,
      dropoff: draft.dropoff,
      requirements: draft.requirements,
      account: draft.account,
      billing: draft.billing,
      serviceType: draft.serviceType,
      vehicle: draft.vehicle,
      collect: draft.collect,
      tip: draft.tip.trim() || null,
    }
    const result = await sendJson<PaymentJob>('/api/fare/jobs', 'POST', body)
    setSaving(false)
    if (!result.ok) {
      setError(result.error)
      return
    }
    const saved = result.data
    const number = saved.jobNumber ? ` #${saved.jobNumber}` : ''
    const pay = saved.fare?.expectedPay
    onSaved(saved, `Trabajo${number} guardado${pay !== null && pay !== undefined ? ` · te toca ${formatCurrency(pay)}` : ''}`)
  }

  if (!fare) return null
  const title = job ? (step.kind === 'review' && !step.fromReading ? 'Tarifa del viaje' : 'Subir captura') : 'Agregar trabajo'

  const footer = step.kind === 'review' ? (
    <>
      <button type="button" onClick={onClose} disabled={saving} className={ghostButton}>Cancelar</button>
      <button type="button" onClick={save} disabled={!canSave} className={primaryButton} style={{ backgroundColor: PAY_ACCENT }}>
        {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
        {saving ? 'Guardando…' : 'Guardar trabajo'}
      </button>
    </>
  ) : undefined

  return (
    <BottomSheet
      title={title}
      subtitle={company.name}
      onClose={onClose}
      onBack={step.kind === 'review' && step.fromReading ? () => setStep({ kind: 'pick' }) : undefined}
      footer={footer}
      stacked={stacked}
      locked={saving || step.kind === 'reading'}
    >
      {step.kind === 'pick' && (
        <div className="space-y-4">
          {sharedMissing && (
            <Notice tone="warn" icon={<TriangleAlert className="h-4 w-4" />}>
              No llegó la captura que compartiste. Elígela aquí, de la galería.
            </Notice>
          )}
          <p className="text-[13px] text-ink-2">
            Sube la captura del trabajo con el número, la hora y la tarifa. Si no cabe en una pantalla, elige las dos capturas juntas.
          </p>
          <PhotoPicker
            files={[]}
            max={FARE_LIMITS.images}
            title="Elegir captura del trabajo"
            hint="De la galería o con la cámara"
            icon={<ScanText className="h-5 w-5" />}
            onChange={read}
          />
          {/* El consejo, a quien todavía no compartió (si la lectura de una compartida falla, sobra) */}
          {initialFiles === undefined && !job && shareHint && (
            <p className="flex items-start gap-2 text-[12px] text-ink-2">
              <Share2 className="mt-0.5 h-3.5 w-3.5 flex-shrink-0" />
              <span>Más rápido: en la captura del trabajo (o en la galería) toca «Compartir» y elige Meditron. Se abre aquí y se lee sola.</span>
            </p>
          )}
          {error && <ErrorBox text={error} />}
          <ManualEntryButton
            title={job?.fare ? 'Corregir la tarifa a mano' : 'Escribirlo a mano'}
            hint={job?.fare ? 'Cambia las líneas de la tarifa sin captura' : 'Sin captura: escribe el Flat Rate y listo'}
            onClick={() => { setError(null); setStep({ kind: 'review', fromReading: false }) }}
          />
        </div>
      )}

      {step.kind === 'reading' && <Reading text={readingText(files.length, sharedTotal)} />}

      {step.kind === 'review' && (
        <div className="space-y-5">
          {charges && charges.length > 0 && <PayHero company={company} charges={charges} byDriver={withDriver && draft.byDriver} />}

          {draft.existing && draft.existing.by !== 'edit' && (
            <Notice icon={<Link2 className="h-4 w-4" style={{ color: PAY_ACCENT }} />}>
              {draft.existing.by === 'number'
                ? <>Ya tenías el trabajo #{draft.existing.job.jobNumber}: se actualiza con esta captura.</>
                : <>Se agrega al trabajo del {formatKeyLong(draft.existing.job.date).toLowerCase()} a las {formatTime12(draft.existing.job.startTime)} (el del cronómetro).</>}
              {draft.existing.by === 'time' && (
                <button type="button" onClick={() => set({ existing: null, tip: '' })} className="mt-1 block font-semibold underline" style={{ color: PAY_ACCENT }}>
                  No, es otro trabajo
                </button>
              )}
            </Notice>
          )}

          {withDriver && (
            <div>
              <div className={labelClass}>¿Quién manejó este viaje?</div>
              <div className="mt-1.5">
                <Segmented label="Quién manejó" value={draft.byDriver ? 'driver' : 'me'} options={[{ value: 'me', label: 'Yo' }, { value: 'driver', label: 'Mi chofer' }]} onChange={value => set({ byDriver: value === 'driver' })} />
              </div>
            </div>
          )}

          {/* Lo único que hace falta para guardar: la tarifa (el Flat Rate) */}
          <ChargesEditor company={company} lines={draft.charges} onChange={lines => set({ charges: lines })} />

          <label className={labelClass}>
            Propina en cash <span className="font-normal text-ink-3">(opcional · cuenta en lo ganado)</span>
            <div className="relative">
              <span className="pointer-events-none absolute left-3 top-1/2 mt-0.5 -translate-y-1/2 text-ink-3">$</span>
              <input type="number" inputMode="decimal" step="0.01" min="0" value={draft.tip} onChange={e => set({ tip: e.target.value })} placeholder="0.00" className={`${inputClass} pl-7 tabular-nums`} style={{ fontSize: '16px' }} />
            </div>
          </label>

          <section className="space-y-3">
            <label className={labelClass}>
              Número del trabajo
              <input value={draft.jobNumber} maxLength={30} onChange={e => set({ jobNumber: e.target.value })} placeholder="Ej: 263249" inputMode="numeric" className={`${inputClass} font-mono`} style={{ fontSize: '16px' }} />
            </label>
            {isNew ? (
              <>
                <label className={labelClass}>
                  Día
                  <input type="date" value={draft.date} max={getFloridaDateString()} onChange={e => set({ date: e.target.value })} className={inputClass} style={{ fontSize: '16px' }} />
                </label>
                <div className="grid grid-cols-2 gap-3">
                  <div className={labelClass}>
                    Empezó
                    <TimeField
                      value={draft.start}
                      onChange={start => set({ start, end: draft.timesGuessed || !draft.end ? plusHour(start) : draft.end, timesGuessed: false })}
                      title="¿A qué hora empezó?"
                      accent={PAY_ACCENT}
                      className={inputClass}
                    />
                  </div>
                  <div className={labelClass}>
                    Terminó
                    <TimeField value={draft.end} onChange={end => set({ end, timesGuessed: false })} title="¿A qué hora terminó?" accent={PAY_ACCENT} className={inputClass} />
                  </div>
                </div>
                {draft.date === today && minutesApart(draft.start, nowTime) > 2 && (
                  <button
                    type="button"
                    onClick={() => set({ start: nowTime, end: draft.timesGuessed || !draft.end ? plusHour(nowTime) : draft.end, timesGuessed: false })}
                    className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-[12px] font-semibold hover:bg-brand/[0.08] touch-manipulation"
                    style={{ color: PAY_ACCENT }}
                  >
                    <Clock className="h-3.5 w-3.5" />
                    Empezó ahora · {formatTime12(new Date(now))}
                  </button>
                )}
                {endLater ? (
                  <p className="flex items-start gap-1.5 text-[12px] text-ink-2">
                    <Info className="mt-0.5 h-3.5 w-3.5 flex-shrink-0" />
                    Queda en curso. Cuando termines, abre el trabajo y toca «Terminar trabajo»: la salida se pone con la hora del teléfono.
                  </p>
                ) : draft.timesGuessed && (
                  <p className="flex items-center gap-1.5 text-[12px] text-ink-2">
                    <Info className="h-3.5 w-3.5 flex-shrink-0" />
                    Hora aproximada. Cámbiala si quieres; si no, se guarda así.
                  </p>
                )}
              </>
            ) : draft.existing && (
              <p className="flex items-center gap-1.5 text-[12px] text-ink-2">
                <Info className="h-3.5 w-3.5 flex-shrink-0" />
                El día y las horas se quedan como están en tu trabajo ({formatTime12(draft.existing.job.startTime)} → {formatTime12(draft.existing.job.endTime)}).
              </p>
            )}
          </section>

          <TripDetailsFields value={draft} onChange={set} />
          {error && <ErrorBox text={error} />}
        </div>
      )}
    </BottomSheet>
  )
}
