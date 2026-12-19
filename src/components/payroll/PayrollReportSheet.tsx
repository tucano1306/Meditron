'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { BadgeCheck, Check, CircleAlert, FileScan, Info, Loader2, Percent, RotateCcw, ScanText, ShieldCheck, UserRound } from 'lucide-react'
import { percentLabel } from '@/lib/fare-share'
import { SAME_MONEY } from '@/lib/job-pay'
import {
  mergeTrips, REPORT_LIMITS, reportControls, reportOnlyLines, tripTotal,
  type AbsentJob, type ReportControl, type ReportSheet,
} from '@/lib/payroll-report'
import type { ApplyOutcome, MatchResult } from '@/lib/payroll-match'
import { formatKeyShort, formatTime12 } from '@/lib/report-format'
import { formatRange } from '@/lib/display'
import { formatCurrency } from '@/lib/utils'
import { BottomSheet } from '../ui/BottomSheet'
import { PAY_ACCENT } from '../payment/shared'
import { ErrorBox, ghostButton, ManualEntryButton, Notice, PhotoPicker, primaryButton, sendImages, sendJson } from '../fare/shared'
import { ReportTripCard } from './ReportTripCard'
import { SheetViewer, type SheetPhoto } from './SheetViewer'
import { buildReview, changeItem, groupOf, reviewed, reviewTotals, type ReviewGroup, type ReviewItem, type ReviewTotals } from './report-review'

// Cotejar el reporte de pago de la compañía: subes las hojas, la IA las lee y
// la app busca cada trabajo por su número en Por Hora y en Por Pago, hace la
// cuenta de cada uno y la audita. Solo se guarda lo que pasó la auditoría.

/** Hojas con letra pequeña: más grandes que las demás fotos */
const SHEET_PHOTO_SIDE = 2400
/** Hojas que se leen a la vez */
const PARALLEL = 3

type SheetRead = { status: 'reading' } | { status: 'ok'; sheet: ReportSheet } | { status: 'error'; error: string }

type Step = { kind: 'pick' } | { kind: 'reading' } | { kind: 'review' } | { kind: 'done'; outcomes: ApplyOutcome[] }

const jobsLabel = (count: number) => `${count} ${count === 1 ? 'trabajo' : 'trabajos'}`
const sheetsLabel = (count: number) => `${count} ${count === 1 ? 'hoja' : 'hojas'}`

const GROUPS: readonly { key: ReviewGroup; title: string; help: string }[] = [
  { key: 'confirm', title: 'Confírmalos tú', help: 'No reclames nada de estos hasta confirmarlos con la hoja' },
  { key: 'differs', title: 'Con diferencia', help: 'Revisados: no salió un pago de menos. Toca cada uno para ver qué no es igual' },
  { key: 'unknown', title: 'No están en la app', help: 'Salen en el reporte y no tienes un trabajo con ese número' },
  { key: 'matches', title: 'Cuadran', help: 'Te pagaron lo que tienes anotado' },
]

/** El total impreso en la hoja frente a lo leído: dice si falta una hoja */
function ControlNotice({ control }: { readonly control: ReportControl }) {
  const name = control.period ? `Semana ${formatRange(control.period.start, control.period.end)}` : 'Total del reporte'
  if (control.ok) {
    return (
      <p className="flex items-start gap-1.5 text-[12px] text-emerald-800">
        <BadgeCheck className="mt-0.5 h-3.5 w-3.5 flex-shrink-0" />
        <span>{name}: los trabajos leídos suman <b>{formatCurrency(control.printed)}</b>, igual que la hoja.</span>
      </p>
    )
  }
  const missing = control.printedTrips !== null && control.printedTrips > control.readTrips ? control.printedTrips - control.readTrips : 0
  return (
    <Notice tone="warn" icon={<CircleAlert className="h-4 w-4" />}>
      <b>{name}:</b> la hoja dice {formatCurrency(control.printed)} y los trabajos leídos suman {formatCurrency(control.read)}.{' '}
      {missing > 0 ? `Falta subir la hoja de ${jobsLabel(missing)}.` : 'Puede faltar una hoja o un monto se leyó mal.'}
    </Notice>
  )
}

function SummaryFigure({ label, value }: { readonly label: string; readonly value: string }) {
  return (
    <div className="min-w-0">
      <div className="truncate text-[11px] text-white/80">{label}</div>
      <div className="text-[16px] font-bold">{value}</div>
    </div>
  )
}

/**
 * La cifra que importa: lo que pagaron de menos, comprobado o no. La resta de
 * los totales la esconde cuando en otros trabajos (o en una propina sin
 * anotar) pagaron de más.
 */
function differenceFigure({ diff, proven, unproven }: ReviewTotals): { label: string; value: string } {
  if (unproven.count > 0) return { label: 'Por comprobar', value: `−${formatCurrency(unproven.amount)}` }
  if (proven.count > 0) return { label: 'Comprobado', value: `−${formatCurrency(proven.amount)}` }
  return { label: 'Diferencia', value: Math.abs(diff) < SAME_MONEY ? 'Cuadra' : `${diff < 0 ? '−' : '+'}${formatCurrency(Math.abs(diff))}` }
}

/** Cómo va la auditoría de todo el reporte */
function AuditSummary({ totals, unknown, children }: { readonly totals: ReviewTotals; readonly unknown: number; readonly children?: React.ReactNode }) {
  const { checked, pending, proven, unproven } = totals
  return (
    <section className="space-y-2 rounded-2xl border border-ink/[0.12] p-3.5">
      <h3 className="flex items-center gap-1.5 text-[14px] font-bold text-ink"><ShieldCheck className="h-4 w-4 text-brand" />Auditoría</h3>
      <div className="grid grid-cols-3 gap-2 text-center">
        {[
          { label: 'Revisados', value: checked, tone: 'bg-emerald-50 text-emerald-800' },
          { label: 'Por confirmar', value: pending, tone: pending > 0 ? 'bg-amber-50 text-amber-800' : 'bg-ink/[0.04] text-ink-2' },
          { label: 'No están', value: unknown, tone: 'bg-ink/[0.04] text-ink-2' },
        ].map(({ label, value, tone }) => (
          <div key={label} className={`rounded-xl px-1 py-2 ${tone}`}>
            <div className="text-[20px] font-bold leading-none tabular-nums">{value}</div>
            <div className="mt-1 text-[11px] font-semibold">{label}</div>
          </div>
        ))}
      </div>
      {unproven.count > 0 && <p className="text-[12px] leading-relaxed text-amber-900"><b>Por comprobar: {formatCurrency(unproven.amount)} menos</b> en {jobsLabel(unproven.count)}. Todavía no es un reclamo: abre cada uno y confírmalo con la hoja.</p>}
      {proven.count > 0 && <p className="text-[12px] leading-relaxed text-red-800"><b>Comprobado: {formatCurrency(proven.amount)} menos</b> en {jobsLabel(proven.count)}.</p>}
      {unproven.count === 0 && proven.count === 0 && pending === 0 && checked > 0 && <p className="text-[12px] text-emerald-800">No hay nada que reclamar en los trabajos que tienes en la app.</p>}
      {children}
    </section>
  )
}

function AbsentList({ jobs }: { readonly jobs: readonly AbsentJob[] }) {
  if (jobs.length === 0) return null
  return (
    <section>
      <h3 className="text-[14px] font-bold text-ink">No salen en estas hojas</h3>
      <p className="text-[12px] text-ink-2">Trabajos tuyos de esas fechas, por cobrar. Antes de preguntar por ellos, mira que subiste todas las hojas y que su número esté bien escrito.</p>
      <div className="mt-2 divide-y divide-ink/[0.08] rounded-xl border border-ink/[0.12] px-3">
        {jobs.map(job => (
          <div key={job.id} className="flex items-center justify-between gap-3 py-2.5 text-[13px]">
            <span className="min-w-0">
              <span className="block truncate font-semibold text-ink">{job.jobNumber ? <span className="font-mono">#{job.jobNumber.replace(/^#/, '')}</span> : 'Sin número'} <span className="font-normal text-ink-2">· {formatKeyShort(job.date)} · {formatTime12(job.startTime)}</span></span>
              <span className="block truncate text-[11px] text-ink-2">{job.company.name}</span>
            </span>
            <span className="flex-shrink-0 font-semibold tabular-nums text-ink">{formatCurrency(job.amount)}</span>
          </div>
        ))}
      </div>
    </section>
  )
}

/** Las fotos en las que sale un trabajo */
function filesWith(conf: string, files: readonly File[], reads: ReadonlyMap<File, SheetRead>): File[] {
  return files.filter(file => {
    const read = reads.get(file)
    return read?.status === 'ok' && read.sheet.trips.some(trip => trip.conf === conf)
  })
}

/** Un trabajo ya guardado, con lo que la app escribió en él */
function FilledJob({ item }: { readonly item: ReviewItem }) {
  const { trip } = item
  const lines = reportOnlyLines(trip, item.job?.mode ?? item.createIn?.mode ?? 'hourly')
  return (
    <li className="flex items-start justify-between gap-3 py-2.5 text-[13px]">
      <span className="min-w-0">
        <span className="block font-semibold text-ink"><span className="font-mono">#{trip.conf}</span>{trip.date && <span className="font-normal text-ink-2"> · {formatKeyShort(trip.date)}</span>}</span>
        <span className="block text-[12px] leading-relaxed text-ink-2">{lines.map(line => `${line.name} ${formatCurrency(line.paid ?? 0)}`).join(' · ')}</span>
      </span>
      <span className="flex-shrink-0 font-bold tabular-nums text-ink">{formatCurrency(tripTotal(trip))}</span>
    </li>
  )
}

interface PayrollReportSheetProps {
  /** Compañía desde la que se abre (se busca en todas) */
  readonly companyId: string
  readonly companyName: string
  /** Trabajo desde el que se abre: sale primero y abierto (si la hoja trae otros, también se llenan) */
  readonly focus?: { readonly id: string; readonly jobNumber: string | null }
  /** Encima de la ventana de un trabajo */
  readonly stacked?: boolean
  /** De qué reporte son las fotos, si no es el de la compañía */
  readonly hint?: string
  /** Por Pago: escribir lo pagado sin fotos */
  readonly onManual?: () => void
  /** Dueño con chofer: el reporte es el de su chofer */
  readonly onDriverReport?: () => void
  readonly onClose: () => void
  /** Se guardó (refresca la lista) */
  readonly onApplied: (message: string) => void
}

export function PayrollReportSheet({ companyId, companyName, focus, stacked, hint, onManual, onDriverReport, onClose, onApplied }: PayrollReportSheetProps) {
  const [step, setStep] = useState<Step>({ kind: 'pick' })
  const [files, setFiles] = useState<File[]>([])
  /** Lo leído de cada foto: las que ya se leyeron no se vuelven a leer */
  const [reads, setReads] = useState<ReadonlyMap<File, SheetRead>>(new Map())
  const [items, setItems] = useState<ReviewItem[]>([])
  const [result, setResult] = useState<MatchResult | null>(null)
  const [learn, setLearn] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  /** Trabajo del que se está viendo la hoja, con sus fotos */
  const [viewing, setViewing] = useState<{ conf: string; photos: SheetPhoto[] } | null>(null)
  const closed = useRef(false)
  useEffect(() => {
    closed.current = false
    return () => { closed.current = true }
  }, [])

  const compared = useMemo(() => items.map(reviewed), [items])
  const totals = useMemo(() => reviewTotals(compared), [compared])
  const sheets = useMemo(() => files.flatMap(file => {
    const read = reads.get(file)
    return read?.status === 'ok' ? [read.sheet] : []
  }), [files, reads])
  const controls = useMemo(() => reportControls(sheets, items.map(item => item.trip)), [sheets, items])
  const viewed = viewing ? items.find(item => item.trip.conf === viewing.conf) ?? null : null
  const focusName = focus?.jobNumber ? `#${focus.jobNumber.replace(/^#/, '')}` : 'este trabajo'
  const focusFound = !focus || items.some(item => item.job?.id === focus.id || item.match.candidates.some(candidate => candidate.id === focus.id))
  const taken = useMemo(() => new Set(items.flatMap(item => (item.job ? [item.job.id] : []))), [items])

  const unread = sheets.reduce((sum, sheet) => sum + sheet.unread, 0)
  const failed = files.filter(file => reads.get(file)?.status === 'error')
  const chosen = items.filter(item => item.selected)
  const chosenTotal = chosen.reduce((sum, item) => sum + tripTotal(item.trip), 0)
  const fillCount = compared.filter(({ item, comparison }) => item.selected && comparison?.fill).length
  const readCount = files.filter(file => { const read = reads.get(file); return read && read.status !== 'reading' }).length

  const read = async () => {
    const pending = files.filter(file => reads.get(file)?.status !== 'ok')
    const done = new Map([...reads].filter(([file, value]) => files.includes(file) && value.status === 'ok'))
    setError(null)
    setReads(new Map(done))
    setStep({ kind: 'reading' })

    const queue = [...pending]
    const worker = async () => {
      for (let file = queue.shift(); file && !closed.current; file = queue.shift()) {
        const current = file
        const response = await sendImages<ReportSheet>('/api/payroll-report/read', 'image', [current], {}, SHEET_PHOTO_SIDE)
        done.set(current, response.ok ? { status: 'ok', sheet: response.data } : { status: 'error', error: response.error })
        if (!closed.current) setReads(new Map(done))
      }
    }
    await Promise.all(Array.from({ length: Math.min(PARALLEL, pending.length) }, worker))
    if (closed.current) return

    const loaded = files.flatMap(file => { const value = done.get(file); return value?.status === 'ok' ? [value.sheet] : [] })
    const trips = mergeTrips(loaded).slice(0, REPORT_LIMITS.trips)
    if (trips.length === 0) {
      const problem = [...done.values()].find(value => value.status === 'error')
      setError(problem?.status === 'error' ? problem.error : 'Estas hojas solo traen totales. Sube también las que tienen los trabajos con su Conf#.')
      setStep({ kind: 'pick' })
      return
    }
    const match = await sendJson<MatchResult>('/api/payroll-report/match', 'POST', { trips, companyId })
    if (closed.current) return
    if (!match.ok) {
      setError(match.error)
      setStep({ kind: 'pick' })
      return
    }
    setResult(match.data)
    setItems(buildReview(trips, match.data, companyId))
    setLearn(false)
    setStep({ kind: 'review' })
  }

  const apply = async () => {
    if (chosen.length === 0) return
    setSaving(true)
    setError(null)
    const response = await sendJson<{ outcomes: ApplyOutcome[] }>('/api/payroll-report/apply', 'POST', {
      items: chosen.map(item => ({
        trip: item.trip,
        mode: item.job?.mode ?? item.createIn?.mode,
        jobId: item.job?.id ?? null,
        link: item.linked,
        companyId: item.job ? null : item.createIn?.companyId,
        // La app llena sola el driving time y la propina que no tenías anotados
        fill: true,
        sameTip: item.confirmed.sameTip === true,
      })),
      learnPlanFor: learn ? result?.plans.map(plan => plan.companyId) : [],
    })
    setSaving(false)
    if (!response.ok) {
      setError(response.error)
      return
    }
    const count = response.data.outcomes.filter(outcome => outcome.ok).length
    if (count > 0) onApplied(`${jobsLabel(count)} ${count === 1 ? 'cotejado' : 'cotejados'} con el reporte`)
    setStep({ kind: 'done', outcomes: response.data.outcomes })
  }

  const update = (conf: string, patch: Partial<ReviewItem>) => setItems(list => list.map(item => (item.trip.conf === conf ? changeItem(item, patch) : item)))

  const openSheet = (conf: string) => {
    const photos = filesWith(conf, files, reads).map((file, i) => ({ id: `${conf}-${i}`, url: URL.createObjectURL(file) }))
    if (photos.length > 0) setViewing({ conf, photos })
  }
  const closeSheet = () => {
    viewing?.photos.forEach(photo => URL.revokeObjectURL(photo.url))
    setViewing(null)
  }

  const filled = step.kind === 'done' ? items.filter(item => step.outcomes.some(outcome => outcome.ok && outcome.conf === item.trip.conf)) : []

  let footer: React.ReactNode
  if (step.kind === 'review') {
    footer = (
      <>
        <button type="button" onClick={onClose} disabled={saving} className={ghostButton}>Cerrar</button>
        <button type="button" onClick={apply} disabled={saving || chosen.length === 0} className={primaryButton} style={{ backgroundColor: PAY_ACCENT }}>
          {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
          {saving ? 'Guardando…' : `Guardar pago${chosen.length > 0 ? ` (${chosen.length})` : ''}`}
        </button>
      </>
    )
  } else if (step.kind === 'done') {
    footer = <button type="button" onClick={onClose} className={primaryButton} style={{ backgroundColor: PAY_ACCENT }}><Check className="h-4 w-4" />Listo</button>
  } else if (step.kind === 'pick' && files.length > 0) {
    footer = (
      <button type="button" onClick={read} className={primaryButton} style={{ backgroundColor: PAY_ACCENT }}>
        <ScanText className="h-4 w-4" />Leer y comparar · {sheetsLabel(files.length)}
      </button>
    )
  }

  return (
    <BottomSheet
      title={focus ? 'Llenar con el reporte de pago' : 'Comparar reporte de pago'}
      subtitle={focus?.jobNumber ? `${companyName} · ${focusName}` : companyName}
      stacked={stacked}
      // Con la hoja abierta encima, Escape cierra la foto y no la revisión
      onClose={viewing ? closeSheet : onClose}
      onBack={step.kind === 'review' ? () => setStep({ kind: 'pick' }) : undefined}
      footer={footer}
      locked={saving}
      wide
    >
      {step.kind === 'pick' && (
        <div className="space-y-4">
          <ol className="space-y-2">
            {[
              `Toma una foto de cada hoja ${hint ?? `del reporte de ${companyName}`}: con uno o con varios trabajos.`,
              'La app busca cada trabajo por su número (Conf#), en Por Hora y en Por Pago, y lo llena con lo que dice la hoja.',
              'Antes de guardar lo audita: si pagaron de menos, te pide confirmarlo con la hoja.',
            ].map((text, i) => (
              <li key={text} className="flex items-start gap-2.5 text-[13px] leading-relaxed text-ink">
                <span className="mt-0.5 flex h-5 w-5 flex-shrink-0 items-center justify-center rounded-full bg-brand-soft text-[11px] font-bold text-brand">{i + 1}</span>
                {text}
              </li>
            ))}
          </ol>
          <PhotoPicker
            files={files}
            max={REPORT_LIMITS.sheets}
            title="Tomar foto del reporte"
            hint="Una foto por hoja, todas las que tengas"
            moreTitle="Otra hoja"
            icon={<FileScan className="h-5 w-5" />}
            camera
            cameraHint="Toda la hoja, derecha y con buena luz"
            maxSide={SHEET_PHOTO_SIDE}
            onChange={picked => { setFiles(picked); setError(null) }}
          />
          {error && <ErrorBox text={error} />}
          {onManual && <ManualEntryButton title="Escribirlo a mano" hint="Sin foto: eliges el trabajo y escribes lo que te pagaron" onClick={onManual} />}
          {onDriverReport && (
            <button type="button" onClick={onDriverReport} className="flex w-full items-center justify-center gap-1.5 py-1 text-[13px] font-semibold text-ink-2 hover:text-ink touch-manipulation">
              <UserRound className="h-4 w-4" />El reporte es de mi chofer
            </button>
          )}
        </div>
      )}

      {step.kind === 'reading' && (
        <div className="flex flex-col items-center gap-4 py-8 text-center" aria-live="polite">
          <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-brand-gradient text-white"><ScanText className="h-7 w-7" /></span>
          <div>
            <div className="text-[16px] font-bold text-ink">{readCount < files.length ? `Leyendo tu reporte · ${readCount} de ${sheetsLabel(files.length)}` : 'Buscando cada trabajo por su número…'}</div>
            <div className="mt-1 text-[12px] text-ink-2">Cada hoja se lee dos veces para comparar las lecturas. No cierres esta ventana</div>
          </div>
          <div className="h-2 w-full max-w-xs overflow-hidden rounded-full bg-ink/[0.08]">
            <div className="h-full rounded-full bg-brand-gradient transition-[width] duration-500" style={{ width: `${Math.max(6, (readCount / Math.max(1, files.length)) * 100)}%` }} />
          </div>
        </div>
      )}

      {step.kind === 'review' && result && (
        <div className="space-y-5">
          <section className="rounded-2xl bg-hero p-4 text-white">
            <div className="text-[12px] font-semibold text-white/80">Te pagaron en {jobsLabel(items.length)}</div>
            <div className="mt-0.5 text-[32px] font-bold leading-none tabular-nums">{formatCurrency(totals.paid)}</div>
            {totals.comparedCount > 0 && (
              <div className="mt-3 border-t border-white/20 pt-3">
                {/* Los que no están en la app no tienen con qué compararse: no entran en la diferencia */}
                {totals.comparedCount < items.length && <div className="mb-1.5 text-[12px] font-semibold text-white/80">{totals.comparedCount === 1 ? 'En el que tienes en la app' : `En los ${totals.comparedCount} que tienes en la app`}</div>}
                <div className={`grid gap-2 tabular-nums ${totals.comparedCount < items.length ? 'grid-cols-3' : 'grid-cols-2'}`}>
                  <SummaryFigure label="Tienes anotado" value={formatCurrency(totals.registered)} />
                  {totals.comparedCount < items.length && <SummaryFigure label="Te pagaron" value={formatCurrency(totals.compared)} />}
                  <SummaryFigure {...differenceFigure(totals)} />
                </div>
              </div>
            )}
          </section>

          <AuditSummary totals={totals} unknown={items.length - totals.comparedCount}>
            <>
              {controls.map(control => <ControlNotice key={`${control.period?.start ?? 'total'}-${control.printed}`} control={control} />)}
              {failed.length > 0 && (
                <Notice tone="warn" icon={<CircleAlert className="h-4 w-4" />}>
                  {failed.length === 1 ? 'Una hoja no se pudo leer' : `${failed.length} hojas no se pudieron leer`}.{' '}
                  <button type="button" onClick={read} className="inline-flex items-center gap-1 font-semibold underline underline-offset-2"><RotateCcw className="h-3 w-3" />Leer otra vez</button>
                </Notice>
              )}
              {unread > 0 && (
                <Notice tone="warn" icon={<CircleAlert className="h-4 w-4" />}>
                  {unread === 1 ? 'Un viaje no se leyó' : `${unread} viajes no se leyeron`}: no se ve su número (Conf#). Toma otra foto de esa hoja completa.
                </Notice>
              )}
            </>
          </AuditSummary>

          {!focusFound && (
            <Notice tone="warn" icon={<CircleAlert className="h-4 w-4" />}>
              <b>{focus?.jobNumber ? `El ${focusName}` : 'Este trabajo'} no sale en {files.length === 1 ? 'esta hoja' : 'estas hojas'}.</b> Mira que su número esté bien escrito o sube la hoja de ese día. Abajo están los que sí se leyeron.
            </Notice>
          )}

          {GROUPS.map(group => {
            // El trabajo desde el que se abrió va primero en su grupo
            const list = compared.filter(entry => groupOf(entry) === group.key)
              .sort((a, b) => Number(b.item.job?.id === focus?.id) - Number(a.item.job?.id === focus?.id))
            if (list.length === 0) return null
            return (
              <section key={group.key}>
                <h3 className="text-[14px] font-bold text-ink">{group.title} <span className="font-semibold text-ink-3">{list.length}</span></h3>
                <p className="text-[12px] text-ink-2">{group.help}</p>
                <div className="mt-2 space-y-2">
                  {list.map(({ item, comparison, audit }) => (
                    <ReportTripCard
                      key={item.trip.conf}
                      item={item}
                      comparison={comparison}
                      audit={audit}
                      companies={result.companies}
                      taken={taken}
                      startOpen={focus !== undefined && item.job?.id === focus.id}
                      onChange={patch => update(item.trip.conf, patch)}
                      onViewSheet={() => openSheet(item.trip.conf)}
                    />
                  ))}
                </div>
              </section>
            )
          })}

          <AbsentList jobs={result.absent} />

          {result.plans.length > 0 && (
            <label className="flex items-start gap-2.5 rounded-xl border border-ink/[0.16] p-3 text-[13px] text-ink touch-manipulation">
              <input type="checkbox" checked={learn} onChange={e => setLearn(e.target.checked)} className="mt-0.5 h-5 w-5 flex-shrink-0" style={{ accentColor: PAY_ACCENT }} />
              <span className="min-w-0">
                <span className="flex items-center gap-1.5 font-semibold"><Percent className="h-3.5 w-3.5" />Usar los porcentajes de este reporte</span>
                {result.plans.map(plan => (
                  <span key={plan.companyId} className="mt-0.5 block text-[12px] text-ink-2">
                    {plan.name}: {plan.changes.slice(0, 4).map(change => `${change.label} ${change.from === null ? 'nuevo' : percentLabel(change.from)} → ${percentLabel(change.to)}`).join(' · ')}
                  </span>
                ))}
                <span className="mt-0.5 block text-[11px] text-ink-3">Los trabajos que aún no te pagan se recalculan con estos porcentajes.</span>
              </span>
            </label>
          )}

          {chosen.length > 0 && (
            <p className="flex items-start gap-1.5 text-[12px] text-ink-2">
              <Info className="mt-0.5 h-3.5 w-3.5 flex-shrink-0" />
              <span>Al guardar, la app llena {chosen.length === 1 ? 'el trabajo marcado' : `los ${chosen.length} trabajos marcados`} con lo que dice el reporte y {chosen.length === 1 ? 'queda cobrado' : 'quedan cobrados'}: {formatCurrency(chosenTotal)}.{fillCount > 0 ? ` En ${jobsLabel(fillCount)} también anota el driving time o la propina que no tenías.` : ''}{totals.pending > 0 ? ` ${totals.pending === 1 ? 'El que falta' : `Los ${totals.pending} que faltan`} por confirmar no se ${totals.pending === 1 ? 'guarda' : 'guardan'}.` : ''}</span>
            </p>
          )}
          {error && <ErrorBox text={error} />}
        </div>
      )}

      {viewing && viewed && <SheetViewer photos={viewing.photos} trip={viewed.trip} onClose={closeSheet} />}

      {step.kind === 'done' && (
        <div className="space-y-3">
          {filled.length > 0 && (
            <>
              <Notice tone="ok" icon={<BadgeCheck className="h-4 w-4" />}>
                <b>{filled.length === 1 ? 'La app llenó este trabajo' : `La app llenó ${jobsLabel(filled.length)}`}</b> con lo que dice el reporte. Al abrir {filled.length === 1 ? 'el trabajo' : 'cada uno'} ves la comparación.
              </Notice>
              <ul className="divide-y divide-ink/[0.08] rounded-xl border border-ink/[0.12] px-3">{filled.map(item => <FilledJob key={item.trip.conf} item={item} />)}</ul>
            </>
          )}
          {step.outcomes.map(outcome => !outcome.ok && (
            <Notice key={outcome.conf} tone="warn" icon={<CircleAlert className="h-4 w-4" />}>
              <b className="font-mono">#{outcome.conf}</b>: {outcome.error}
            </Notice>
          ))}
        </div>
      )}
    </BottomSheet>
  )
}
