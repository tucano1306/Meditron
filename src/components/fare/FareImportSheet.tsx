'use client'

import { useMemo, useState } from 'react'
import { Check, ChevronDown, Info, Link2, Loader2, Pencil, Plus, ScanText, Trash2, TriangleAlert } from 'lucide-react'
import { applyPlan, driverShareLines, FARE_LIMITS, fareExtraOf, percentLabel, round2, splitDriverPay, type FareCharge } from '@/lib/fare-share'
import { formatKeyLong, formatTime12 } from '@/lib/report-format'
import { formatCurrency, getFloridaDateString } from '@/lib/utils'
import type { PayCompany } from '@/lib/pay-companies'
import type { PaymentJob } from '@/lib/payment-jobs'
import { BottomSheet } from '../ui/BottomSheet'
import { TimeField } from '../TimeField'
import { PAY_ACCENT } from '../payment/shared'
import {
  ErrorBox, ghostButton, inputClass, labelClass, ManualEntryButton, Notice, parseAmount, PhotoPicker, primaryButton, Reading, Segmented, sendImages, sendJson,
} from './shared'

// Subir un trabajo de una compañía de % del viaje: se elige la captura (o dos
// si el trabajo no cabe en una), la IA la lee, se revisa lo que te toca y se
// guarda. También sirve para escribirlo a mano o corregir la tarifa después.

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

interface ChargeDraft { label: string; amount: string }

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
}

type Step = { kind: 'pick' } | { kind: 'reading' } | { kind: 'review'; fromReading: boolean }

/** "13:00" + 60 min */
function plusHour(time: string): string {
  const [h, m] = time.split(':').map(Number)
  return `${String((h + 1) % 24).padStart(2, '0')}:${String(m).padStart(2, '0')}`
}

/** "HH:MM" de un instante en Florida */
function floridaTime(iso: string): string {
  return new Intl.DateTimeFormat('en-GB', { timeZone: 'America/New_York', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(iso))
}

/** Sin hora: termina ahora y empezó una hora antes (sin pasar de medianoche). Se ve y se puede cambiar. */
function defaultTimes(): { start: string; end: string } {
  const [h, m] = floridaTime(new Date().toISOString()).split(':').map(Number)
  const end = Math.max(h * 60 + m - (m % 5), 5)
  const start = Math.max(end - 60, 0)
  const hhmm = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`
  return { start: hhmm(start), end: hhmm(end) }
}

function emptyDraft(): Draft {
  return {
    existing: null, date: getFloridaDateString(), ...defaultTimes(), timesGuessed: true, jobNumber: '',
    charges: [{ label: 'Flat Rate', amount: '' }], byDriver: false,
    passenger: '', pickup: '', dropoff: '', requirements: '', account: '', billing: '', serviceType: '', vehicle: '', collect: null,
  }
}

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
    charges: fare && fare.charges.length > 0 ? fare.charges.map(c => ({ label: c.label, amount: String(c.amount) })) : emptyDraft().charges,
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
    charges: charges.length > 0 ? charges.map(c => ({ label: c.label, amount: String(c.amount) })) : emptyDraft().charges,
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
  }
}

/** Líneas de la tarifa ya escritas (sin las vacías); null si alguna está mal */
function chargesOf(drafts: readonly ChargeDraft[]): FareCharge[] | null {
  const charges: FareCharge[] = []
  for (const line of drafts) {
    const label = line.label.replaceAll(/\s+/g, ' ').trim()
    if (!label && !line.amount.trim()) continue
    const amount = parseAmount(line.amount)
    if (!label || amount === null || Math.abs(amount) > FARE_LIMITS.amount) return null
    charges.push({ label, amount: round2(amount) })
  }
  return charges
}

// ── Lo que te toca ────────────────────────────────────────────────────────────

function PayHero({ company, charges, byDriver }: { readonly company: PayCompany; readonly charges: FareCharge[]; readonly byDriver: boolean }) {
  const fare = company.fare
  if (!fare) return null
  const mine = applyPlan(charges, fare.plan)
  // Dueño con chofer: lo que le pone él a su chofer (y lo que la compañía le paga directo)
  const driver = byDriver && fare.role === 'owner' && fare.hasDriver
    ? splitDriverPay(driverShareLines(charges, fare.driverPlan), fare.companyPaysExtras)
    : null
  // Chofer de un dueño: de quién viene lo suyo
  const hired = fare.role === 'hired' && fare.companyPaysExtras ? splitDriverPay(mine.lines.map(l => ({ label: l.label, amount: l.share })), true) : null
  const fareTotal = round2(charges.reduce((sum, c) => sum + c.amount, 0))
  return (
    <div className="rounded-2xl bg-[rgba(15,123,108,0.07)] p-4">
      <div className="text-[11px] font-semibold uppercase tracking-wide text-[#0f7b6c]">{fare.role === 'owner' ? 'Te pagan' : 'Te toca'}</div>
      <div className="mt-1 text-[34px] font-bold leading-none tabular-nums text-[#0f7b6c]">{formatCurrency(mine.total)}</div>
      <div className="mt-2 text-[12px] text-[#787774] tabular-nums">de {formatCurrency(fareTotal)} de tarifa del viaje</div>
      {driver && (
        <div className="mt-3 border-t border-[rgba(15,123,108,0.15)] pt-3 text-[12px]">
          <div className="grid grid-cols-2 gap-2">
            <div>
              <div className="text-[#787774]">Le pagas a tu chofer</div>
              <div className="text-[16px] font-bold tabular-nums text-[#37352f]">{formatCurrency(driver.fromOwner)}</div>
            </div>
            <div>
              <div className="text-[#787774]">Te queda</div>
              <div className="text-[16px] font-bold tabular-nums text-[#37352f]">{formatCurrency(round2(mine.total - driver.fromOwner))}</div>
            </div>
          </div>
          {driver.fromCompany > 0 && (
            <p className="mt-2 text-[#787774] tabular-nums">{company.name} le paga a él {formatCurrency(driver.fromCompany)} directo (propina, gasolina, peajes).</p>
          )}
        </div>
      )}
      {hired && hired.fromCompany > 0 && (
        <div className="mt-3 grid grid-cols-2 gap-2 border-t border-[rgba(15,123,108,0.15)] pt-3 text-[12px]">
          <div>
            <div className="text-[#787774]">Te paga el dueño</div>
            <div className="text-[16px] font-bold tabular-nums text-[#37352f]">{formatCurrency(hired.fromOwner)}</div>
          </div>
          <div>
            <div className="truncate text-[#787774]">Te paga {company.name}</div>
            <div className="text-[16px] font-bold tabular-nums text-[#37352f]">{formatCurrency(hired.fromCompany)}</div>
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
  // La línea recién agregada recibe el cursor
  const [added, setAdded] = useState(false)
  const charges = chargesOf(lines)
  const share = charges && company.fare ? applyPlan(charges, company.fare.plan) : null
  const update = (i: number, patch: Partial<ChargeDraft>) => onChange(lines.map((line, j) => (j === i ? { ...line, ...patch } : line)))
  const showEditor = editing || !charges || charges.length === 0

  return (
    <section className="space-y-2">
      <div className="flex items-center justify-between">
        <h3 className="text-[13px] font-semibold text-[#37352f]">Tarifa del viaje</h3>
        {!showEditor && (
          <button type="button" onClick={() => setEditing(true)} className="flex items-center gap-1 rounded-lg px-2 py-1 text-[12px] font-semibold hover:bg-[rgba(46,117,204,0.06)]" style={{ color: PAY_ACCENT }}>
            <Pencil className="h-3.5 w-3.5" /> Corregir
          </button>
        )}
      </div>

      {showEditor ? (
        <div className="space-y-2 rounded-xl border border-[rgba(55,53,47,0.16)] p-3">
          {lines.map((line, i) => (
            <div key={i} className="flex items-center gap-2">
              <input
                value={line.label}
                maxLength={FARE_LIMITS.label}
                onChange={e => update(i, { label: e.target.value })}
                placeholder="Ej: Flat Rate"
                aria-label="Línea de la tarifa"
                autoFocus={added && i === lines.length - 1}
                className="min-w-0 flex-1 rounded-lg border border-[rgba(55,53,47,0.16)] px-2.5 py-2 text-[#37352f] focus:border-[#37352f] focus:outline-none"
                style={{ fontSize: '16px' }}
              />
              <span className="relative w-28 flex-shrink-0">
                <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[13px] text-[#9b9a97]">$</span>
                <input
                  type="number"
                  inputMode="decimal"
                  step="0.01"
                  value={line.amount}
                  onChange={e => update(i, { amount: e.target.value })}
                  placeholder="0.00"
                  aria-label={`Monto de ${line.label || 'la línea'}`}
                  className="w-full rounded-lg border border-[rgba(55,53,47,0.16)] py-2 pl-6 pr-2.5 text-right tabular-nums text-[#37352f] focus:border-[#37352f] focus:outline-none"
                  style={{ fontSize: '16px' }}
                />
              </span>
              <button type="button" onClick={() => onChange(lines.filter((_, j) => j !== i))} aria-label={`Quitar ${line.label || 'línea'}`} className="flex-shrink-0 rounded-lg p-2 text-[#9b9a97] hover:bg-red-50 hover:text-red-600">
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
          ))}
          <div className="flex items-center justify-between">
            {lines.length < FARE_LIMITS.lines ? (
              <button type="button" onClick={() => { setAdded(true); onChange([...lines, { label: '', amount: '' }]) }} className="flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-[13px] font-semibold hover:bg-[rgba(46,117,204,0.06)]" style={{ color: PAY_ACCENT }}>
                <Plus className="h-4 w-4" /> Agregar línea
              </button>
            ) : <span />}
            {charges && charges.length > 0 && (
              <button type="button" onClick={() => setEditing(false)} className="rounded-lg bg-[#37352f] px-3 py-1.5 text-[12px] font-semibold text-white">Listo</button>
            )}
          </div>
          {!charges && <p className="text-[12px] text-red-600">Cada línea necesita un nombre y un monto.</p>}
        </div>
      ) : share && (
        <div className="divide-y divide-[rgba(55,53,47,0.08)] rounded-xl border border-[rgba(55,53,47,0.09)]">
          {share.lines.map((line, i) => (
            <div key={i} className="flex items-center gap-3 px-3 py-2.5">
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[14px] text-[#37352f]">{line.label}</span>
                <span className="block text-[12px] tabular-nums text-[#787774]">{formatCurrency(line.amount)}</span>
              </span>
              {line.percent === null ? (
                <span className="flex-shrink-0 rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-800">sin %</span>
              ) : (
                <span className="flex-shrink-0 text-right">
                  <span className="block text-[14px] font-semibold tabular-nums text-[#37352f]">{formatCurrency(line.share)}</span>
                  <span className="block text-[11px] tabular-nums text-[#9b9a97]">{percentLabel(line.percent)}</span>
                </span>
              )}
            </div>
          ))}
        </div>
      )}
      {share && share.unknown.length > 0 && (
        <Notice tone="warn" icon={<TriangleAlert className="h-4 w-4" />}>
          {share.unknown.join(', ')} no {share.unknown.length === 1 ? 'está' : 'están'} en tus porcentajes y cuenta $0. Agrégalo en la compañía o espera el reporte de pago.
        </Notice>
      )}
    </section>
  )
}

// ── Más datos del viaje (plegado) ─────────────────────────────────────────────

const MORE_FIELDS: { key: 'passenger' | 'pickup' | 'dropoff' | 'requirements' | 'account' | 'billing' | 'serviceType' | 'vehicle'; label: string; max: number; long?: boolean }[] = [
  { key: 'pickup', label: 'Recogida', max: 200 },
  { key: 'dropoff', label: 'Destino', max: 200 },
  { key: 'passenger', label: 'Pasajero', max: 80 },
  { key: 'account', label: 'Cuenta (cliente)', max: 80 },
  { key: 'requirements', label: 'Indicaciones', max: FARE_LIMITS.text, long: true },
  { key: 'billing', label: 'Cómo paga el cliente', max: 60 },
  { key: 'serviceType', label: 'Servicio', max: 80 },
  { key: 'vehicle', label: 'Vehículo', max: 30 },
]

function MoreDetails({ draft, onChange }: { readonly draft: Draft; readonly onChange: (patch: Partial<Draft>) => void }) {
  const [open, setOpen] = useState(false)
  const filled = MORE_FIELDS.filter(f => draft[f.key].trim()).length
  return (
    <section className="rounded-xl border border-[rgba(55,53,47,0.09)]">
      <button type="button" onClick={() => setOpen(o => !o)} aria-expanded={open} className="flex w-full items-center gap-2 px-3 py-2.5 text-left touch-manipulation">
        <span className="min-w-0 flex-1">
          <span className="block text-[13px] font-semibold text-[#37352f]">Datos del viaje</span>
          <span className="block truncate text-[12px] text-[#787774]">
            {draft.pickup && draft.dropoff ? `${draft.pickup} → ${draft.dropoff}` : filled > 0 ? `${filled} datos` : 'Opcional · recogida, destino, pasajero…'}
          </span>
        </span>
        <ChevronDown className={`h-4 w-4 flex-shrink-0 text-[#9b9a97] transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <div className="space-y-3 border-t border-[rgba(55,53,47,0.09)] px-3 py-3 animate-fade-in">
          {MORE_FIELDS.map(field => (
            <label key={field.key} className={labelClass}>
              {field.label}
              {field.long ? (
                <textarea value={draft[field.key]} maxLength={field.max} rows={2} onChange={e => onChange({ [field.key]: e.target.value })} className={`${inputClass} resize-none`} style={{ fontSize: '16px' }} />
              ) : (
                <input value={draft[field.key]} maxLength={field.max} onChange={e => onChange({ [field.key]: e.target.value })} className={inputClass} style={{ fontSize: '16px' }} />
              )}
            </label>
          ))}
          <div>
            <div className={labelClass}>¿Le cobras al cliente?</div>
            <div className="mt-1">
              <Segmented
                label="Le cobras al cliente"
                value={draft.collect === null ? 'unknown' : draft.collect ? 'yes' : 'no'}
                options={[{ value: 'no', label: 'No' }, { value: 'yes', label: 'Sí' }, { value: 'unknown', label: 'No sé' }]}
                onChange={value => onChange({ collect: value === 'unknown' ? null : value === 'yes' })}
              />
            </div>
          </div>
        </div>
      )}
    </section>
  )
}

// ── Hoja ──────────────────────────────────────────────────────────────────────

interface FareImportSheetProps {
  readonly company: PayCompany
  /** Trabajo que ya tienes: se le sube la captura o se corrige su tarifa */
  readonly job?: PaymentJob
  /** Empezar escribiendo a mano (o corrigiendo la tarifa del trabajo) */
  readonly startManual?: boolean
  /** Se abre encima de la hoja del trabajo */
  readonly stacked?: boolean
  readonly onClose: () => void
  readonly onSaved: (job: PaymentJob, message: string) => void
}

export function FareImportSheet({ company, job, startManual = false, stacked = false, onClose, onSaved }: FareImportSheetProps) {
  const fare = company.fare
  const [step, setStep] = useState<Step>(startManual ? { kind: 'review', fromReading: false } : { kind: 'pick' })
  const [files, setFiles] = useState<File[]>([])
  const [draft, setDraft] = useState<Draft>(() => (job ? draftOfJob(job) : emptyDraft()))
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const set = (patch: Partial<Draft>) => setDraft(d => ({ ...d, ...patch }))

  const charges = useMemo(() => chargesOf(draft.charges), [draft.charges])
  const withDriver = fare?.role === 'owner' && fare.hasDriver
  const isNew = draft.existing === null
  const timesOk = !isNew || (draft.date && draft.start && draft.end)
  const canSave = Boolean(charges && charges.length > 0 && timesOk && !saving)

  const read = async (chosen: File[]) => {
    setFiles(chosen)
    if (chosen.length === 0) return
    setStep({ kind: 'reading' })
    setError(null)
    const result = await sendImages<{ reading: JobReading; match: Match | null }>('/api/fare/read-job', 'images', chosen, { companyId: company.id })
    if (!result.ok) {
      setError(result.error)
      setStep({ kind: 'pick' })
      return
    }
    setDraft(draftOfReading(result.data.reading, result.data.match, job))
    setStep({ kind: 'review', fromReading: true })
  }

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
          <p className="text-[13px] text-[#787774]">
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
          {error && <ErrorBox text={error} />}
          <ManualEntryButton
            title={job?.fare ? 'Corregir la tarifa a mano' : 'Escribirlo a mano'}
            hint={job?.fare ? 'Cambia las líneas de la tarifa sin captura' : 'Sin captura: escribe el Flat Rate y listo'}
            onClick={() => { setError(null); setStep({ kind: 'review', fromReading: false }) }}
          />
        </div>
      )}

      {step.kind === 'reading' && <Reading text={files.length > 1 ? 'Leyendo las capturas…' : 'Leyendo la captura…'} />}

      {step.kind === 'review' && (
        <div className="space-y-5">
          {charges && charges.length > 0 && <PayHero company={company} charges={charges} byDriver={withDriver && draft.byDriver} />}

          {draft.existing && draft.existing.by !== 'edit' && (
            <Notice icon={<Link2 className="h-4 w-4" style={{ color: PAY_ACCENT }} />}>
              {draft.existing.by === 'number'
                ? <>Ya tenías el trabajo #{draft.existing.job.jobNumber}: se actualiza con esta captura.</>
                : <>Se agrega al trabajo del {formatKeyLong(draft.existing.job.date).toLowerCase()} a las {formatTime12(draft.existing.job.startTime)} (el del cronómetro).</>}
              {draft.existing.by === 'time' && (
                <button type="button" onClick={() => set({ existing: null })} className="mt-1 block font-semibold underline" style={{ color: PAY_ACCENT }}>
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
                {draft.timesGuessed && (
                  <p className="flex items-center gap-1.5 text-[12px] text-[#787774]">
                    <Info className="h-3.5 w-3.5 flex-shrink-0" />
                    Hora aproximada. Cámbiala si quieres; si no, se guarda así.
                  </p>
                )}
              </>
            ) : draft.existing && (
              <p className="flex items-center gap-1.5 text-[12px] text-[#787774]">
                <Info className="h-3.5 w-3.5 flex-shrink-0" />
                El día y las horas se quedan como están en tu trabajo ({formatTime12(draft.existing.job.startTime)} → {formatTime12(draft.existing.job.endTime)}).
              </p>
            )}
          </section>

          <MoreDetails draft={draft} onChange={set} />
          {error && <ErrorBox text={error} />}
        </div>
      )}
    </BottomSheet>
  )
}
