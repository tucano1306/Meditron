'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { BadgeCheck, Check, ChevronDown, CircleAlert, FileScan, Loader2, Percent, Plus, ScanText, Search, Trash2, X } from 'lucide-react'
import {
  applyPlan, chargeKey, cleanJobNumber, FARE_LIMITS, lineKey, percentLabel, round2, splitDriverPay, storedParkingFloor, sumAmounts,
  type PaidLine, type PlanChange, type PayrollTarget,
} from '@/lib/fare-share'
import { formatKeyShort, formatTime12 } from '@/lib/report-format'
import { formatCurrency, getFloridaDateString } from '@/lib/utils'
import type { PayCompany } from '@/lib/pay-companies'
import type { PaymentJob } from '@/lib/payment-jobs'
import type { JobPage } from '@/lib/job-page'
import { BottomSheet } from '../ui/BottomSheet'
import { TimeField, formatTimeValue } from '../TimeField'
import { PAY_ACCENT, PendingPill } from '../payment/shared'
import { JobStatusPill } from '../payment/JobStatus'
import { useFetchData } from '../payment/data'
import { uploadProofs } from '../payment/pay-proofs'
import { isJobPhoto, oneJobField } from './job-photo'
import {
  ErrorBox, ghostButton, ManualEntryButton, Notice, parseAmount, PhotoPicker, primaryButton, Reading, Segmented, sendImages, sendJson, type ApiResult,
} from './shared'

// Subir el reporte de pago de una compañía de % del viaje: la IA lee cada
// trabajo (Conf#), la app lo busca por su número, compara lo pagado con lo que
// tocaba y, al aplicar, deja cada trabajo cobrado con lo que pagaron.

interface ReadItem {
  conf: string
  date: string | null
  time: string | null
  durationHours: number | null
  pickup: string | null
  dropoff: string | null
  lines: PaidLine[]
  printedTotal: number | null
  consistent: boolean
  job: PaymentJob | null
}

interface LineDraft { label: string; percent: string; amount: string }

interface ItemDraft extends Omit<ReadItem, 'lines'> {
  /** Identifica la tarjeta (dos escritos a mano pueden no tener número aún) */
  uid: string
  /** Escrito a mano (sin foto del reporte) */
  manual: boolean
  lines: LineDraft[]
  selected: boolean
}

/** Los reportes en papel tienen letra pequeña: las fotos van con más resolución */
const REPORT_PHOTO_SIDE = 2400

let manualCount = 0
const nextUid = () => `manual-${++manualCount}`

/** El parking garantizado de la compañía, si lo que te toca guardado en el trabajo ya lo cuenta */
function myParkingFloor(job: PaymentJob | null, company: PayCompany): number | null {
  const fare = job?.fare
  if (!fare || !company.fare) return null
  return storedParkingFloor(fare.charges, company.fare.plan, company.fare.parkingFloor, fare.expectedPay)
}

/**
 * Lo que se propone que te pagaron en un trabajo escrito a mano: lo que te
 * tocaba de cada parte (sus % del Flat Rate y lo que te devuelven), o solo el
 * % del Flat Rate si no tiene tarifa.
 */
function linesForJob(job: PaymentJob | null, company: PayCompany, target: PayrollTarget): LineDraft[] {
  const plan = (target === 'me' ? company.fare?.plan : company.fare?.driverPlan) ?? []
  const charges = job?.fare?.charges ?? []
  const shares = applyPlan(charges, plan, target === 'me' ? myParkingFloor(job, company) : null).lines.filter(l => l.share > 0)
  if (shares.length > 0) return shares.map(l => ({ label: l.label, percent: String(l.percent), amount: String(l.share) }))
  const flat = plan.find(l => chargeKey(l.label) === chargeKey('Flat Rate'))
  return [{ label: 'Flat Rate', percent: flat ? String(flat.percent) : '', amount: '' }]
}

function manualItem(job: PaymentJob | null, company: PayCompany, target: PayrollTarget): ItemDraft {
  return {
    uid: nextUid(),
    manual: true,
    conf: job?.jobNumber ?? '',
    job,
    date: job?.date ?? getFloridaDateString(),
    time: null,
    durationHours: null,
    pickup: job?.tripFrom ?? null,
    dropoff: job?.tripTo ?? null,
    printedTotal: null,
    consistent: true,
    lines: linesForJob(job, company, target),
    selected: true,
  }
}

/** Trabajos que se muestran al buscar */
const SEARCH_LIMIT = 15
/** Letras mínimas para buscar */
const SEARCH_MIN = 2

/** El texto cuando dejas de escribir (para no buscar con cada letra) */
function useSettled(value: string, ms = 300): string {
  const [settled, setSettled] = useState(value)
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), ms)
    return () => clearTimeout(timer)
  }, [value, ms])
  return settled
}

/** Un trabajo encontrado: su número, cuándo, la ruta, cómo va y lo que esperas */
function FoundJob({ job, expected, paid, onPick }: {
  readonly job: PaymentJob
  readonly expected: number | null
  /** Ya tiene anotado lo que pagaron: no se agrega otra vez */
  readonly paid: boolean
  readonly onPick: () => void
}) {
  const route = [job.tripFrom, job.tripTo].filter(Boolean).join(' → ') || job.client
  return (
    <button
      type="button"
      onClick={onPick}
      disabled={paid}
      className="flex w-full items-center gap-3 rounded-xl border border-ink/[0.12] bg-white px-3 py-2.5 text-left transition-colors hover:border-brand/[0.45] hover:bg-brand/[0.03] disabled:opacity-60 disabled:hover:border-ink/[0.12] disabled:hover:bg-white touch-manipulation"
    >
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[14px] font-semibold text-ink">
          {job.jobNumber ? <span className="font-mono">#{job.jobNumber}</span> : 'Sin número'}
          <span className="font-normal text-ink-2"> · {formatKeyShort(job.date)} · {formatTime12(job.startTime)}</span>
        </span>
        {route && <span className="mt-0.5 block truncate text-[12px] text-ink-2">{route}</span>}
        <span className="mt-1.5 flex flex-wrap items-center gap-1.5">
          <JobStatusPill closed={job.closedAt !== null} small />
          {paid
            ? <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700"><BadgeCheck className="h-3 w-3" />Ya tiene su pago</span>
            : job.paymentStatus === 'pending' && <PendingPill small />}
        </span>
      </span>
      <span className="flex flex-shrink-0 flex-col items-end gap-1">
        {expected !== null && (
          <span className="text-right">
            <span className="block text-[10px] font-semibold uppercase tracking-wide text-ink-3">Esperas</span>
            <span className="block text-[15px] font-bold tabular-nums text-ink">{formatCurrency(expected)}</span>
          </span>
        )}
        {!paid && <span className="inline-flex items-center gap-1 text-[12px] font-semibold" style={{ color: PAY_ACCENT }}><Plus className="h-3.5 w-3.5" />Agregar</span>}
      </span>
    </button>
  )
}

/** Buscar por su número los trabajos que te pagaron, o anotar uno que no está */
function ManualPicker({ company, target, taken, onAdd }: {
  readonly company: PayCompany
  readonly target: PayrollTarget
  readonly taken: ReadonlySet<string>
  readonly onAdd: (item: ItemDraft) => void
}) {
  const [query, setQuery] = useState('')
  const text = useSettled(query.trim().replace(/^#/, ''))
  const searching = text.length >= SEARCH_MIN
  const params = new URLSearchParams({ companyId: company.id, q: text, by: 'number', limit: String(SEARCH_LIMIT) })
  const { data, loading } = useFetchData<JobPage>(searching ? `/api/payment/jobs?${params}` : null)
  const found = searching && data ? data.jobs.filter(job => !taken.has(job.id)) : []
  const waiting = query.trim().replace(/^#/, '') !== text || (searching && loading)
  const paidOf = (job: PaymentJob) => Boolean(target === 'me' ? job.fare?.reconciledAt : job.fare?.driverReconciledAt)

  const pick = (item: ItemDraft) => {
    onAdd(item)
    setQuery('')
  }

  return (
    <div className="space-y-2 rounded-xl border border-ink/[0.12] p-3">
      <div className="text-[12px] font-semibold text-ink">{target === 'driver' ? '¿Qué viajes le pagaron a tu chofer?' : '¿Qué trabajos te pagaron?'}</div>
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-3" aria-hidden />
        <input
          type="text"
          inputMode="search"
          enterKeyHint="search"
          autoComplete="off"
          value={query}
          maxLength={40}
          onChange={e => setQuery(e.target.value)}
          placeholder="Número del trabajo (Conf#)"
          aria-label="Buscar el trabajo por su número"
          className="w-full rounded-lg border border-ink/[0.16] bg-white py-2.5 pl-9 pr-9 text-ink placeholder:text-ink-4 focus:border-brand focus:outline-none"
          style={{ fontSize: '16px' }}
        />
        {waiting && searching && <Loader2 className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin text-ink-3" aria-hidden />}
        {!waiting && query && (
          <button type="button" onClick={() => setQuery('')} aria-label="Borrar la búsqueda" className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md p-1 text-ink-3 hover:text-ink">
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      {!searching && <p className="text-[11px] text-ink-3">Escribe el número del trabajo y elígelo para anotar lo que te pagaron.</p>}

      {found.length > 0 && (
        <div className="space-y-1.5">
          {found.map(job => (
            <FoundJob
              key={job.id}
              job={job}
              expected={expectedOf(job, company, target)}
              paid={paidOf(job)}
              onPick={() => pick(manualItem(job, company, target))}
            />
          ))}
        </div>
      )}

      {searching && !waiting && data && found.length === 0 && (
        <p className="rounded-lg bg-ink/[0.04] px-3 py-2 text-[12px] text-ink-2">
          No hay trabajos de {company.name} con “{text}”.
        </p>
      )}

      {target === 'me' && (
        <button
          type="button"
          onClick={() => pick({ ...manualItem(null, company, target), conf: searching && found.length === 0 ? text : '' })}
          className="flex items-center gap-1.5 rounded-lg px-1 py-1 text-[12px] font-semibold hover:bg-brand/[0.06]"
          style={{ color: PAY_ACCENT }}
        >
          <Plus className="h-3.5 w-3.5" />
          {searching && !waiting && found.length === 0 ? `Agregar #${text} como trabajo nuevo` : 'Otro trabajo que no está en la lista'}
        </button>
      )}
    </div>
  )
}

type Outcome = { conf: string; ok: true; job: PaymentJob; created: boolean } | { conf: string; ok: false; error: string }

type Step =
  | { kind: 'pick' }
  | { kind: 'reading'; done: number; total: number }
  /** unread: viajes que se ven en las fotos pero sin su Conf# legible · failed: fotos que no se pudieron leer */
  | { kind: 'review'; planChanges: PlanChange[]; unread: number; failed?: { count: number; error: string } }
  | { kind: 'done'; outcomes: Outcome[]; planUpdated: boolean }

function linesOf(drafts: readonly LineDraft[]): PaidLine[] | null {
  const lines: PaidLine[] = []
  for (const line of drafts) {
    const label = line.label.replaceAll(/\s+/g, ' ').trim()
    if (!label && !line.amount.trim()) continue
    const amount = parseAmount(line.amount)
    const percent = line.percent.trim() ? parseAmount(line.percent) : null
    if (!label || amount === null || Math.abs(amount) > FARE_LIMITS.amount) return null
    if (line.percent.trim() && (percent === null || percent < 0 || percent > 100)) return null
    lines.push({ label, percent, amount: round2(amount) })
  }
  return lines.length > 0 ? lines : null
}

/** Lo que tocaba en ese trabajo (tuyo o de tu chofer), si se sabe */
function expectedOf(job: PaymentJob | null, company: PayCompany, target: PayrollTarget): number | null {
  const fare = job?.fare
  if (!fare || !company.fare) return null
  if (target === 'me') return fare.expectedPay
  if (fare.expectedDriverPay !== null) return fare.expectedDriverPay
  return fare.charges.length > 0 ? applyPlan(fare.charges, company.fare.driverPlan).total : null
}

/** Lo que tocaba de cada parte (para comparar línea por línea) */
function expectedLines(job: PaymentJob | null, company: PayCompany, target: PayrollTarget): Map<string, number> {
  const fare = job?.fare
  if (!fare || fare.charges.length === 0 || !company.fare) return new Map()
  const plan = target === 'me' ? company.fare.plan : company.fare.driverPlan
  return new Map(applyPlan(fare.charges, plan, target === 'me' ? myParkingFloor(job, company) : null).lines.map(l => [lineKey(l.label), l.share]))
}

/** Se puede aplicar: con número; los del chofer necesitan el trabajo; los nuevos, día y hora */
function applicable(item: ItemDraft, target: PayrollTarget): boolean {
  if (!cleanJobNumber(item.conf)) return false
  if (target === 'driver') return item.job !== null
  return item.job !== null || Boolean(item.date && item.time)
}

function alreadyApplied(item: ReadItem | ItemDraft, target: PayrollTarget): boolean {
  const fare = item.job?.fare
  return Boolean(fare && (target === 'me' ? fare.reconciledAt : fare.driverReconciledAt))
}

function toDraft(item: ReadItem, target: PayrollTarget, index: number): ItemDraft {
  const draft: ItemDraft = {
    ...item,
    uid: `read-${index}-${item.conf}`,
    manual: false,
    lines: item.lines.map(l => ({ label: l.label, percent: l.percent === null ? '' : String(l.percent), amount: String(l.amount) })),
    selected: false,
  }
  draft.selected = item.consistent && applicable(draft, target) && !alreadyApplied(item, target)
  return draft
}

function DiffBadge({ paid, expected }: { readonly paid: number; readonly expected: number | null }) {
  if (expected === null) return <span className="rounded-full bg-ink/[0.06] px-2 py-0.5 text-[11px] font-semibold text-ink-2">Sin tarifa para comparar</span>
  const diff = round2(paid - expected)
  if (Math.abs(diff) < 0.01) {
    return <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-semibold text-emerald-800"><BadgeCheck className="h-3 w-3" />Cuadra</span>
  }
  if (diff < 0) return <span className="rounded-full bg-red-100 px-2 py-0.5 text-[11px] font-semibold text-red-700">Pagaron {formatCurrency(-diff)} menos</span>
  return <span className="rounded-full bg-sky-100 px-2 py-0.5 text-[11px] font-semibold text-sky-800">{formatCurrency(diff)} de más</span>
}

function ItemCard({ item, company, target, onChange, onRemove }: {
  readonly item: ItemDraft
  readonly company: PayCompany
  readonly target: PayrollTarget
  readonly onChange: (patch: Partial<ItemDraft>) => void
  /** Solo los escritos a mano se quitan */
  readonly onRemove: () => void
}) {
  const [open, setOpen] = useState(!item.consistent || item.manual)
  // La línea recién agregada recibe el cursor
  const [added, setAdded] = useState(false)
  const lines = linesOf(item.lines)
  const paid = lines ? sumAmounts(lines) : null
  const canApply = applicable(item, target) && lines !== null
  const expected = expectedOf(item.job, company, target)
  const perLine = useMemo(() => expectedLines(item.job, company, target), [item.job, company, target])
  const updateLine = (i: number, patch: Partial<LineDraft>) => onChange({ lines: item.lines.map((l, j) => (j === i ? { ...l, ...patch } : l)) })
  const when = [item.date ? formatKeyShort(item.date) : null, item.time ? formatTimeValue(item.time) : null].filter(Boolean).join(' · ')

  let status: React.ReactNode
  if (!applicable(item, target)) {
    let missing = 'Falta el día o la hora'
    if (!cleanJobNumber(item.conf)) missing = 'Falta el número del trabajo'
    else if (target === 'driver') missing = 'No está en tus trabajos'
    status = <span className="text-[11px] font-semibold text-ink-3">{missing}</span>
  } else if (!item.job) {
    status = <span className="rounded-full bg-brand/[0.1] px-2 py-0.5 text-[11px] font-semibold" style={{ color: PAY_ACCENT }}>Nuevo: se agrega</span>
  } else if (paid !== null) {
    status = <DiffBadge paid={paid} expected={expected} />
  }

  return (
    <div className={`rounded-xl border ${item.selected ? 'border-brand/[0.45] bg-brand/[0.03]' : 'border-ink/[0.12]'}`}>
      <div className="flex items-center gap-3 px-3 py-3">
        <input
          type="checkbox"
          checked={item.selected && canApply}
          disabled={!canApply}
          onChange={e => onChange({ selected: e.target.checked })}
          aria-label={`Aplicar el trabajo #${item.conf}`}
          className="h-5 w-5 flex-shrink-0 disabled:opacity-40"
          style={{ accentColor: PAY_ACCENT }}
        />
        <button type="button" onClick={() => setOpen(o => !o)} aria-expanded={open} className="flex min-w-0 flex-1 items-center gap-2 text-left touch-manipulation">
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[14px] font-semibold text-ink">
              {item.conf ? <span className="font-mono">#{item.conf}</span> : 'Trabajo'}
              {when && <span className="font-normal text-ink-2"> · {when}</span>}
            </span>
            <span className="mt-1 flex flex-wrap items-center gap-1.5">
              {status}
              {alreadyApplied(item, target) && <span className="text-[11px] text-ink-3">Ya estaba aplicado</span>}
              {!item.consistent && <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-700"><CircleAlert className="h-3 w-3" />Revísalo</span>}
            </span>
          </span>
          <span className="flex-shrink-0 text-right">
            <span className="block text-[15px] font-bold tabular-nums text-ink">{paid === null ? '—' : formatCurrency(paid)}</span>
            {expected !== null && <span className="block text-[11px] tabular-nums text-ink-3">esperabas {formatCurrency(expected)}</span>}
          </span>
          <ChevronDown className={`h-4 w-4 flex-shrink-0 text-ink-3 transition-transform ${open ? 'rotate-180' : ''}`} />
        </button>
      </div>

      {open && (
        <div className="space-y-2 border-t border-ink/[0.09] px-3 py-3 animate-fade-in">
          {item.manual && !item.job?.jobNumber && (
            <label className="block text-[11px] font-semibold text-ink">
              Trabajo #
              <input
                value={item.conf}
                maxLength={30}
                onChange={e => onChange({ conf: e.target.value })}
                placeholder="Ej: 263249"
                className="mt-1 w-full rounded-lg border border-ink/[0.16] px-2 py-1.5 font-mono text-ink focus:border-brand focus:outline-none"
                style={{ fontSize: '16px' }}
              />
            </label>
          )}
          {item.manual && <p className="text-[11px] text-ink-2">Escribe lo que te pagaron de cada línea (el % es opcional).</p>}
          {!item.consistent && (
            <p className="text-[12px] text-amber-800">
              {item.printedTotal !== null
                ? <>Las líneas no suman el total del reporte ({formatCurrency(item.printedTotal)}). Compáralas con la foto y corrígelas.</>
                : <>No se leyó el total de este trabajo. Compara las líneas con la foto.</>}
            </p>
          )}
          {item.lines.map((line, i) => {
            const expectedShare = perLine.get(lineKey(line.label))
            return (
              <div key={i} className="space-y-0.5">
                <div className="flex items-center gap-1.5">
                  <input
                    value={line.label}
                    maxLength={FARE_LIMITS.label}
                    onChange={e => updateLine(i, { label: e.target.value })}
                    aria-label="Línea del pago"
                    autoFocus={added && i === item.lines.length - 1}
                    className="min-w-0 flex-1 rounded-lg border border-ink/[0.16] px-2 py-1.5 text-ink focus:border-brand focus:outline-none"
                    style={{ fontSize: '16px' }}
                  />
                  <span className="relative w-16 flex-shrink-0">
                    <input
                      type="number" inputMode="decimal" step="0.001" min="0" max="100"
                      value={line.percent}
                      onChange={e => updateLine(i, { percent: e.target.value })}
                      aria-label={`Porcentaje de ${line.label}`}
                      className="w-full rounded-lg border border-ink/[0.16] py-1.5 pl-1.5 pr-5 text-right tabular-nums text-ink focus:border-brand focus:outline-none"
                      style={{ fontSize: '16px' }}
                    />
                    <span className="pointer-events-none absolute right-1.5 top-1/2 -translate-y-1/2 text-[12px] text-ink-3">%</span>
                  </span>
                  <span className="relative w-24 flex-shrink-0">
                    <span className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-[12px] text-ink-3">$</span>
                    <input
                      type="number" inputMode="decimal" step="0.01"
                      value={line.amount}
                      onChange={e => updateLine(i, { amount: e.target.value })}
                      aria-label={`Monto de ${line.label}`}
                      className="w-full rounded-lg border border-ink/[0.16] py-1.5 pl-5 pr-2 text-right tabular-nums text-ink focus:border-brand focus:outline-none"
                      style={{ fontSize: '16px' }}
                    />
                  </span>
                  <button type="button" onClick={() => onChange({ lines: item.lines.filter((_, j) => j !== i) })} aria-label={`Quitar ${line.label}`} className="flex-shrink-0 rounded-lg p-1.5 text-ink-3 hover:bg-red-50 hover:text-red-600">
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
                {expectedShare !== undefined && parseAmount(line.amount) !== null && Math.abs((parseAmount(line.amount) ?? 0) - expectedShare) >= 0.01 && (
                  <p className="pl-1 text-[11px] tabular-nums text-red-600">Esperabas {formatCurrency(expectedShare)}</p>
                )}
              </div>
            )
          })}
          <button type="button" onClick={() => { setAdded(true); onChange({ lines: [...item.lines, { label: '', percent: '', amount: '' }] }) }} className="flex items-center gap-1.5 rounded-lg px-2 py-1 text-[12px] font-semibold hover:bg-brand/[0.06]" style={{ color: PAY_ACCENT }}>
            <Plus className="h-3.5 w-3.5" /> Agregar línea
          </button>
          {!item.job && target === 'me' && (
            <div className="grid grid-cols-2 gap-2 pt-1">
              <label className="block text-[11px] font-semibold text-ink">
                Día
                <input type="date" value={item.date ?? ''} onChange={e => onChange({ date: e.target.value || null })} className="mt-1 w-full rounded-lg border border-ink/[0.16] px-2 py-1.5 text-ink" style={{ fontSize: '16px' }} />
              </label>
              <div className="block text-[11px] font-semibold text-ink">
                Hora
                <TimeField value={item.time ?? ''} onChange={time => onChange({ time })} title="¿A qué hora fue?" accent={PAY_ACCENT} className="mt-1 w-full rounded-lg border border-ink/[0.16] px-2 py-1.5" />
              </div>
            </div>
          )}
          {lines === null && <p className="text-[12px] text-red-600">Cada línea necesita un nombre y un monto (el % es opcional, de 0 a 100).</p>}
          {item.manual && (
            <button type="button" onClick={onRemove} className="flex items-center gap-1.5 rounded-lg px-1 py-1 text-[12px] font-semibold text-red-600 hover:bg-red-50">
              <Trash2 className="h-3.5 w-3.5" /> Quitar este trabajo
            </button>
          )}
        </div>
      )}
    </div>
  )
}

interface PayrollRead {
  items: ReadItem[]
  unread: number
  planChanges: PlanChange[]
  proofIds?: string[]
}

/** Lecturas a la vez (cada una es una llamada a la IA) */
const READ_PARALLEL = 3

/** Cada foto de un trabajo en su propia lectura; las demás, de a FARE_LIMITS.images */
function readBatches(files: readonly File[]): File[][] {
  const batches = files.filter(isJobPhoto).map(file => [file])
  const pages = files.filter(file => !isJobPhoto(file))
  for (let i = 0; i < pages.length; i += FARE_LIMITS.images) batches.push(pages.slice(i, i + FARE_LIMITS.images))
  return batches
}

async function inParallel<T, R>(list: readonly T[], limit: number, work: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(list.length)
  let next = 0
  const worker = async () => {
    while (next < list.length) {
      const i = next++
      results[i] = await work(list[i])
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, list.length) }, worker))
  return results
}

/** El mismo trabajo en dos fotos: se queda el que cuadra o el más completo */
function betterItem(a: ReadItem, b: ReadItem): ReadItem {
  if (a.consistent !== b.consistent) return a.consistent ? a : b
  return b.lines.length > a.lines.length ? b : a
}

type MergedRead =
  | { ok: true; items: ReadItem[]; unread: number; planChanges: PlanChange[]; proofIds: string[]; failed: { count: number; error: string } | null }
  | { ok: false; error: string }

/** Junta las lecturas de cada foto. Un % del plan solo se propone si todas las fotos dicen lo mismo */
function mergeReads(results: readonly ApiResult<PayrollRead>[]): MergedRead {
  const good = results.flatMap(result => (result.ok ? [result.data] : []))
  const bad = results.flatMap(result => (result.ok ? [] : [result.error]))
  if (good.length === 0) return { ok: false, error: bad[0] ?? 'No se pudo leer el reporte' }
  const byConf = new Map<string, ReadItem>()
  for (const data of good) {
    for (const item of data.items) {
      const seen = byConf.get(item.conf)
      byConf.set(item.conf, seen ? betterItem(seen, item) : item)
    }
  }
  const changes = new Map<string, PlanChange | null>()
  for (const change of good.flatMap(data => data.planChanges)) {
    const seen = changes.get(change.label)
    changes.set(change.label, seen === undefined || (seen && Math.abs(seen.to - change.to) < 0.001) ? change : null)
  }
  return {
    ok: true,
    items: [...byConf.values()],
    unread: good.reduce((sum, data) => sum + (data.unread ?? 0), 0),
    planChanges: [...changes.values()].filter((change): change is PlanChange => change !== null),
    proofIds: good.flatMap(data => data.proofIds ?? []),
    failed: bad.length > 0 ? { count: bad.length, error: bad[0] } : null,
  }
}

interface PayrollImportSheetProps {
  readonly company: PayCompany
  readonly onClose: () => void
  /** Se aplicó el pago (refresca la lista) */
  readonly onApplied: (message: string) => void
  /** Abrir directo a escribirlo a mano o en el reporte del chofer (las fotos del tuyo van en PayrollReportSheet) */
  readonly start?: 'manual' | 'driver'
  /** Volver a la hoja desde la que se abrió */
  readonly onBack?: () => void
}

export function PayrollImportSheet({ company, onClose, onApplied, start, onBack }: PayrollImportSheetProps) {
  const fare = company.fare
  const withDriver = fare?.role === 'owner' && fare.hasDriver
  const [target, setTarget] = useState<PayrollTarget>(start === 'driver' && withDriver ? 'driver' : 'me')
  const [step, setStep] = useState<Step>(start === 'manual' ? { kind: 'review', planChanges: [], unread: 0 } : { kind: 'pick' })
  const [files, setFiles] = useState<File[]>([])
  const [items, setItems] = useState<ItemDraft[]>([])
  const [learn, setLearn] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  /** Se escribe a mano (sin leer las fotos del reporte) */
  const [manual, setManual] = useState(start === 'manual')
  // Regla de seguridad: lo que te pagaron queda cobrado solo con la foto del
  // reporte. Las fotos leídas ya quedan guardadas (sus ids); a mano, se toman aquí
  const [readProofIds, setReadProofIds] = useState<string[]>([])
  const [manualPhotos, setManualPhotos] = useState<File[]>([])
  const proofUploads = useRef(new Map<File, string>())
  const needsPhoto = target === 'me' && manual && manualPhotos.length === 0

  const startManual = () => {
    setError(null)
    setItems([])
    setLearn(false)
    setManual(true)
    // Las hojas que ya tomó sirven de foto del reporte
    setManualPhotos(files)
    setStep({ kind: 'review', planChanges: [], unread: 0 })
  }

  const chosen = items.filter(item => item.selected && applicable(item, target) && linesOf(item.lines) !== null)
  const paidTotal = round2(chosen.reduce((sum, item) => sum + sumAmounts(linesOf(item.lines) ?? []), 0))
  // De lo que le toca a tu chofer, lo que le pagas tú (si la compañía le paga lo demás directo)
  const ownerOwes = target === 'driver' && fare?.companyPaysExtras
    ? round2(chosen.reduce((sum, item) => sum + splitDriverPay(linesOf(item.lines) ?? [], true).fromOwner, 0))
    : null
  const expectedTotal = chosen.every(item => expectedOf(item.job, company, target) !== null)
    ? round2(chosen.reduce((sum, item) => sum + (expectedOf(item.job, company, target) ?? 0), 0))
    : null

  // Cada foto de un trabajo se lee sola (así no se mezcla con otro); las hojas
  // completas de la galería, de a tres. Al final se junta todo por Conf#
  const read = async () => {
    if (files.length === 0) return
    const batches = readBatches(files)
    let done = 0
    setStep({ kind: 'reading', done, total: batches.length })
    setError(null)
    const results = await inParallel(batches, READ_PARALLEL, async batch => {
      const result = await sendImages<PayrollRead>('/api/fare/read-payroll', 'images', batch, { companyId: company.id, target, ...oneJobField(batch) }, REPORT_PHOTO_SIDE)
      done += 1
      setStep({ kind: 'reading', done, total: batches.length })
      return result
    })
    const read = mergeReads(results)
    if (!read.ok) {
      setError(read.error)
      setStep({ kind: 'pick' })
      return
    }
    setItems(read.items.map((item, i) => toDraft(item, target, i)))
    setReadProofIds(read.proofIds)
    setLearn(false)
    setManual(false)
    setStep({ kind: 'review', planChanges: read.planChanges, unread: read.unread, failed: read.failed ?? undefined })
  }

  const apply = async () => {
    if (chosen.length === 0 || needsPhoto) return
    setSaving(true)
    setError(null)
    let proofIds = readProofIds
    if (target === 'me' && manual) {
      const uploaded = await uploadProofs(manualPhotos, 'report', company.id, proofUploads.current)
      if (!uploaded.ok) {
        setSaving(false)
        setError(uploaded.error)
        return
      }
      proofIds = uploaded.data
    }
    const result = await sendJson<{ outcomes: Outcome[]; planUpdated: boolean }>('/api/fare/payroll', 'POST', {
      companyId: company.id,
      target,
      learnPlan: learn,
      ...(target === 'me' ? { proofIds } : {}),
      items: chosen.map(item => ({
        conf: item.conf,
        jobId: item.job?.id ?? null,
        date: item.date,
        time: item.time,
        durationHours: item.durationHours,
        pickup: item.pickup,
        dropoff: item.dropoff,
        lines: linesOf(item.lines),
      })),
    })
    setSaving(false)
    if (!result.ok) {
      setError(result.error)
      return
    }
    const done = result.data.outcomes.filter(o => o.ok).length
    if (done > 0) onApplied(`${done} ${done === 1 ? 'trabajo cobrado' : 'trabajos cobrados'} · ${formatCurrency(paidTotal)}`)
    setStep({ kind: 'done', outcomes: result.data.outcomes, planUpdated: result.data.planUpdated })
  }

  if (!fare) return null

  // A mano directo no hay paso de fotos: la flecha vuelve a la hoja de antes
  let back: (() => void) | undefined
  if (step.kind === 'review' && start !== 'manual') back = () => setStep({ kind: 'pick' })
  else if (step.kind === 'review' || step.kind === 'pick') back = onBack

  let footer: React.ReactNode
  if (step.kind === 'review') {
    footer = (
      <>
        <button type="button" onClick={onClose} disabled={saving} className={ghostButton}>Cancelar</button>
        <button type="button" onClick={apply} disabled={saving || chosen.length === 0 || needsPhoto} className={primaryButton} style={{ backgroundColor: PAY_ACCENT }}>
          {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
          {saving ? 'Guardando…' : `Aplicar pago${chosen.length > 0 ? ` (${chosen.length})` : ''}`}
        </button>
      </>
    )
  } else if (step.kind === 'done') {
    footer = <button type="button" onClick={onClose} className={primaryButton} style={{ backgroundColor: PAY_ACCENT }}><Check className="h-4 w-4" />Listo</button>
  }

  return (
    <BottomSheet
      title={target === 'driver' ? 'Reporte de tu chofer' : 'Me pagaron'}
      subtitle={company.name}
      onClose={onClose}
      onBack={back}
      footer={footer}
      locked={saving || step.kind === 'reading'}
      wide
    >
      {step.kind === 'pick' && (
        <div className="space-y-4">
          {withDriver && (
            <div className="space-y-1.5">
              <div className="text-[12px] font-semibold text-ink">¿De quién es el reporte?</div>
              <Segmented label="De quién es el reporte" value={target} options={[{ value: 'me', label: 'Mío' }, { value: 'driver', label: 'De mi chofer' }]} onChange={setTarget} />
              <p className="text-[12px] text-ink-2">
                {target === 'me' && 'Lo que la compañía te pagó a ti por cada viaje.'}
                {target === 'driver' && (fare?.companyPaysExtras
                  ? 'Lo que le toca a tu chofer por cada viaje. Tú le pagas su % del Flat Rate; la compañía le paga lo demás directo.'
                  : 'Lo que la compañía calculó para tu chofer: así sabes cuánto le debes.')}
              </p>
            </div>
          )}
          {!withDriver && (
            <p className="text-[13px] text-ink-2">
              {fare?.role === 'hired'
                ? 'Toma una foto de cada trabajo del reporte de pago que te pasa el dueño del vehículo, con el teléfono de lado. La IA busca cada trabajo por su número (Conf#) y llena lo que te pagaron en cada uno.'
                : 'Toma una foto de cada trabajo del reporte de pago, con el teléfono de lado. La IA busca cada trabajo por su número (Conf#) y llena lo que te pagaron en cada uno.'}
            </p>
          )}
          <PhotoPicker
            files={files}
            max={FARE_LIMITS.reportPhotos}
            title="Tomar foto de cada trabajo"
            hint="Un trabajo por foto, con el teléfono de lado"
            moreTitle="Otro trabajo"
            icon={<FileScan className="h-5 w-5" />}
            camera
            jobFrame
            maxSide={REPORT_PHOTO_SIDE}
            onChange={picked => { setFiles(picked); setError(null) }}
          />
          {files.length > 0 && (
            <button type="button" onClick={read} className={`${primaryButton} w-full`} style={{ backgroundColor: PAY_ACCENT }}>
              <ScanText className="h-4 w-4" />
              {files.length === 1 ? 'Leer el reporte · 1 foto' : `Leer el reporte · ${files.length} fotos`}
            </button>
          )}
          {error && <ErrorBox text={error} />}
          <ManualEntryButton
            title="Escribirlo a mano"
            hint={target === 'driver' ? 'Sin foto: eliges el viaje y escribes lo que le pagaron' : 'Eliges el trabajo, escribes lo que te pagaron y tomas la foto del reporte'}
            onClick={startManual}
          />
        </div>
      )}

      {step.kind === 'reading' && <Reading text={step.total > 1 ? `Leyendo el reporte · ${step.done} de ${step.total}` : 'Leyendo el reporte…'} />}

      {step.kind === 'review' && (
        <div className="space-y-4">
          <div className="rounded-2xl bg-emerald-600/[0.07] p-4">
            <div className="text-[11px] font-semibold uppercase tracking-wide text-emerald-600">{target === 'driver' ? 'Le toca a tu chofer' : 'Te pagaron'}</div>
            <div className="mt-1 text-[32px] font-bold leading-none tabular-nums text-emerald-600">{formatCurrency(paidTotal)}</div>
            <div className="mt-2 flex flex-wrap items-center gap-2 text-[12px] text-ink-2 tabular-nums">
              <span>{chosen.length} de {items.length} {items.length === 1 ? 'trabajo' : 'trabajos'}</span>
              {expectedTotal !== null && chosen.length > 0 && <DiffBadge paid={paidTotal} expected={expectedTotal} />}
            </div>
            {ownerOwes !== null && chosen.length > 0 && (
              <div className="mt-3 flex items-center justify-between gap-3 border-t border-emerald-600/[0.15] pt-3 text-[13px] tabular-nums">
                <span className="text-ink-2">Le pagas tú (su % del Flat Rate)</span>
                <span className="text-[16px] font-bold text-ink">{formatCurrency(ownerOwes)}</span>
              </div>
            )}
          </div>

          {step.unread > 0 && (
            <Notice tone="warn" icon={<CircleAlert className="h-4 w-4" />}>
              {step.unread === 1 ? 'Un viaje de la foto no se leyó' : `${step.unread} viajes de la foto no se leyeron`}: no se ve su número (Conf#). Vuelve atrás y tómale otra foto a ese trabajo.
            </Notice>
          )}
          {step.failed && (
            <Notice tone="warn" icon={<CircleAlert className="h-4 w-4" />}>
              {step.failed.count === 1 ? 'Una foto no se leyó' : `${step.failed.count} fotos no se leyeron`}: {step.failed.error}
            </Notice>
          )}

          {/* A mano, lo tuyo queda cobrado solo con la foto del reporte */}
          {manual && target === 'me' && (
            <div className="space-y-1.5" data-report-photos>
              <div className="text-[12px] font-semibold text-ink">Foto del reporte de pago</div>
              <PhotoPicker
                files={manualPhotos}
                max={FARE_LIMITS.reportPhotos}
                title="Tomar la foto de cada trabajo"
                hint="Sin ella no queda cobrado: es el respaldo del pago"
                moreTitle="Otro trabajo"
                icon={<FileScan className="h-5 w-5" />}
                camera
                jobFrame
                compact={manualPhotos.length > 0}
                disabled={saving}
                maxSide={REPORT_PHOTO_SIDE}
                onChange={setManualPhotos}
              />
              {needsPhoto && items.length > 0 && <p className="text-[12px] font-semibold text-amber-800">Toma la foto del reporte para aplicar el pago.</p>}
            </div>
          )}

          {manual && (
            <ManualPicker
              company={company}
              target={target}
              taken={new Set(items.flatMap(item => (item.job ? [item.job.id] : [])))}
              onAdd={item => setItems(list => [...list, item])}
            />
          )}

          <div className="space-y-2">
            {items.map(item => (
              <ItemCard
                key={item.uid}
                item={item}
                company={company}
                target={target}
                onChange={patch => setItems(list => list.map(it => (it.uid === item.uid ? { ...it, ...patch } : it)))}
                onRemove={() => setItems(list => list.filter(it => it.uid !== item.uid))}
              />
            ))}
          </div>

          {step.planChanges.length > 0 && (
            <label className="flex items-start gap-2.5 rounded-xl border border-ink/[0.16] p-3 text-[13px] text-ink touch-manipulation">
              <input type="checkbox" checked={learn} onChange={e => setLearn(e.target.checked)} className="mt-0.5 h-4 w-4" style={{ accentColor: PAY_ACCENT }} />
              <span className="min-w-0">
                <span className="flex items-center gap-1.5 font-semibold"><Percent className="h-3.5 w-3.5" />Usar los porcentajes de este reporte</span>
                <span className="mt-0.5 block text-[12px] text-ink-2">
                  {step.planChanges.slice(0, 4).map(c => `${c.label} ${c.from === null ? 'nuevo' : percentLabel(c.from)} → ${percentLabel(c.to)}`).join(' · ')}
                  {step.planChanges.length > 4 ? ` · +${step.planChanges.length - 4}` : ''}
                </span>
                <span className="mt-0.5 block text-[11px] text-ink-3">Los trabajos que aún no te pagan se recalculan con estos porcentajes.</span>
              </span>
            </label>
          )}
          {error && <ErrorBox text={error} />}
        </div>
      )}

      {step.kind === 'done' && (
        <div className="space-y-3">
          {step.outcomes.some(o => o.ok) && (
            <Notice tone="ok" icon={<BadgeCheck className="h-4 w-4" />}>
              {(() => {
                const ok = step.outcomes.filter(o => o.ok)
                const created = ok.filter(o => o.ok && o.created).length
                return (
                  <>
                    <b>{ok.length} {ok.length === 1 ? 'trabajo' : 'trabajos'}</b> {target === 'driver' ? 'con lo que le toca a tu chofer' : 'quedaron cobrados'}
                    {created > 0 && <> ({created} {created === 1 ? 'nuevo' : 'nuevos'})</>}.
                    {step.planUpdated && <> Tus porcentajes se actualizaron.</>}
                  </>
                )
              })()}
            </Notice>
          )}
          {step.outcomes.filter(o => !o.ok).map(o => (
            <Notice key={o.conf} tone="warn" icon={<CircleAlert className="h-4 w-4" />}>
              <b className="font-mono">#{o.conf}</b>: {!o.ok && o.error}
            </Notice>
          ))}
        </div>
      )}
    </BottomSheet>
  )
}
