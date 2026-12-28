'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { useSession } from 'next-auth/react'
import { BadgeCheck, Check, ChevronRight, CircleAlert, FileScan, History, Info, Loader2, Percent, RotateCcw, ScanText, ShieldCheck, UserRound } from 'lucide-react'
import { percentLabel } from '@/lib/fare-share'
import { SAME_MONEY } from '@/lib/job-pay'
import {
  mergeTrips, REPORT_LIMITS, reportControls, reportOnlyLines, tripTotal,
  type AbsentJob, type ReportControl, type ReportSheet,
} from '@/lib/payroll-report'
import type { ApplyOutcome, MatchResult } from '@/lib/payroll-match'
import { formatKeyShort, formatTime12 } from '@/lib/report-format'
import { formatRange } from '@/lib/display'
import { formatCurrency, getFloridaDateString } from '@/lib/utils'
import { JobNumber } from '../JobNumber'
import { BottomSheet } from '../ui/BottomSheet'
import { PAY_ACCENT } from '../payment/shared'
import { uploadProofs } from '../payment/pay-proofs'
import { oneJobField } from '../fare/job-photo'
import { ErrorBox, ghostButton, ManualEntryButton, Notice, PhotoPicker, primaryButton, sendImages, sendJson } from '../fare/shared'
import { notify } from '../ui/SaveNotice'
import { clearDraft, draftLabel, isUnfinished, loadDraft, saveDraft, type ReportDraft } from './report-draft'
import { ReportJobWindow, type JobRef } from './ReportJobWindow'
import { ReportTripCard, tripCardId } from './ReportTripCard'
import { ReviewAsk } from './ReviewAsk'
import { keepSheets, loadSavedSheets, SHEET_PHOTO_SIDE, sheetsOf } from './sheet-photos'
import { SheetViewer, type SheetPhoto } from './SheetViewer'
import { buildReview, changeItem, groupOf, isDriveMoved, keepCorrections, needsSaving, reviewed, reviewTotals, sheetPayOf, type ReviewGroup, type ReviewItem, type ReviewTotals } from './report-review'

// Cotejar el reporte de pago de la compañía: subes las hojas, la IA las lee y
// la app busca cada trabajo por su número en Por Hora y en Por Pago, hace la
// cuenta de cada uno y la audita. Solo se guarda lo que pasó la auditoría. Desde
// la revisión se abre cada trabajo encima, y si se sale queda guardada (report-draft).

/** Hojas que se leen a la vez */
const PARALLEL = 3

type SheetRead = { status: 'reading' } | { status: 'ok'; sheet: ReportSheet } | { status: 'error'; error: string }

/** Fotos de hojas que se mandan al guardar el reporte (lo que acepta el servidor) */
const MAX_SHEET_PROOFS = 60

type Step = { kind: 'pick' } | { kind: 'reading' } | { kind: 'review' } | { kind: 'done'; outcomes: ApplyOutcome[]; filled: ReviewItem[] }

const jobsLabel = (count: number) => `${count} ${count === 1 ? 'trabajo' : 'trabajos'}`
/** Las fotos que se suben: una por trabajo (con la cámara del marco) o la hoja completa */
const photosLabel = (count: number) => `${count} ${count === 1 ? 'foto' : 'fotos'}`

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

/** "hoy · 3:40 PM" o "jue 17 dic · 3:40 PM" */
function readAtLabel(readAt: number): string {
  const day = getFloridaDateString(new Date(readAt))
  return `${day === getFloridaDateString() ? 'hoy' : formatKeyShort(day)} · ${formatTime12(new Date(readAt))}`
}

function AbsentList({ jobs, onView }: { readonly jobs: readonly AbsentJob[]; readonly onView: (job: JobRef) => void }) {
  if (jobs.length === 0) return null
  return (
    <section>
      <h3 className="text-[14px] font-bold text-ink">No salen en estas hojas</h3>
      <p className="text-[12px] text-ink-2">Trabajos tuyos de esas fechas, por cobrar. Antes de preguntar por ellos, mira que subiste todas las hojas y que su número esté bien escrito.</p>
      <div className="mt-2 divide-y divide-ink/[0.08] rounded-xl border border-ink/[0.12] px-3">
        {jobs.map(job => (
          <button key={job.id} type="button" onClick={() => onView(job)} aria-label={`Ver el trabajo ${job.jobNumber ?? 'sin número'}`} className="flex w-full items-center justify-between gap-3 py-2.5 text-left text-[13px] touch-manipulation">
            <span className="min-w-0">
              <span className="block truncate font-semibold text-ink">{job.jobNumber ? <JobNumber value={job.jobNumber} /> : 'Sin número'} <span className="font-normal text-ink-2">· {formatKeyShort(job.date)} · {formatTime12(job.startTime)}</span></span>
              <span className="block truncate text-[11px] text-ink-2">{job.company.name}</span>
            </span>
            <span className="inline-flex flex-shrink-0 items-center gap-1 font-semibold tabular-nums text-ink">{formatCurrency(job.amount)}<ChevronRight className="h-4 w-4 text-ink-4" /></span>
          </button>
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
        <span className="block font-semibold text-ink"><JobNumber value={trip.conf} />{trip.date && <span className="font-normal text-ink-2"> · {formatKeyShort(trip.date)}</span>}</span>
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
  /** Hojas ya guardadas con los trabajos: se leen otra vez sin tomar otra foto (recuperar lo que pagaron) */
  readonly savedPhotos?: readonly string[]
  readonly onClose: () => void
  /** Se guardó (refresca la lista) */
  readonly onApplied: (message: string) => void
}

/** Cómo empieza la ventana: con la revisión guardada, o de cero (ofreciendo la de otro trabajo o compañía) */
interface Start {
  readonly run: number
  readonly draft: ReportDraft | null
  readonly offer: ReportDraft | null
}

export function PayrollReportSheet(props: PayrollReportSheetProps) {
  const { companyId, focus, savedPhotos } = props
  const userId = useSession().data?.user?.id ?? null
  const focusId = focus?.id ?? null
  const focusNumber = focus?.jobNumber?.replace(/^#/, '') ?? null
  // Con las hojas guardadas de varios trabajos se empieza con ellas, no con la revisión a medias de la compañía
  const withSaved = (savedPhotos?.length ?? 0) > 0
  const [start, setStart] = useState<Start | null>(null)

  useEffect(() => {
    if (!userId) return
    let active = true
    loadDraft(userId).then(draft => {
      if (!active) return
      // Se sigue sola si es la de este trabajo o, desde la compañía, si a la de esta compañía le falta algo
      const here = draft !== null && (focusId
        ? draft.items.some(item => item.job?.id === focusId || item.trip.conf === focusNumber)
        : !withSaved && draft.companyId === companyId && isUnfinished(draft))
      // Se decide una vez, al abrir
      setStart(current => current ?? { run: 0, draft: here ? draft : null, offer: here ? null : draft })
    })
    return () => { active = false }
  }, [userId, companyId, focusId, focusNumber, withSaved])

  if (!start || !userId) return null
  return (
    <ReportReview
      {...props}
      key={start.run}
      userId={userId}
      draft={start.draft}
      offer={start.offer}
      onResume={() => setStart({ run: start.run + 1, draft: start.offer, offer: null })}
      onRestart={() => {
        void clearDraft()
        setStart({ run: start.run + 1, draft: null, offer: null })
      }}
    />
  )
}

interface ReportReviewProps extends PayrollReportSheetProps {
  readonly userId: string
  /** La revisión guardada con la que se sigue */
  readonly draft: ReportDraft | null
  /** Otra revisión guardada que se puede retomar */
  readonly offer: ReportDraft | null
  readonly onResume: () => void
  /** Borra la revisión y empieza otra */
  readonly onRestart: () => void
}

const readsOf = (draft: ReportDraft): ReadonlyMap<File, SheetRead> => new Map(draft.files.map((file, i) => {
  const sheet = draft.sheets[i]
  return [file, sheet ? { status: 'ok', sheet } : { status: 'error', error: 'No se pudo leer' }]
}))

function ReportReview({ userId, draft, offer, onResume, onRestart, focus, stacked, hint, onManual, onDriverReport, savedPhotos, onClose, onApplied, ...opened }: ReportReviewProps) {
  // Al seguir una revisión, la compañía es la de cuando se leyó
  const companyId = draft?.companyId ?? opened.companyId
  const companyName = draft?.companyName ?? opened.companyName
  const [step, setStep] = useState<Step>({ kind: draft ? 'review' : 'pick' })
  const [files, setFiles] = useState<File[]>(draft?.files ?? [])
  /** Lo leído de cada foto: las que ya se leyeron no se vuelven a leer */
  const [reads, setReads] = useState<ReadonlyMap<File, SheetRead>>(() => (draft ? readsOf(draft) : new Map()))
  const [readAt, setReadAt] = useState(draft?.readAt ?? 0)
  const [items, setItems] = useState<ReviewItem[]>(draft?.items ?? [])
  const [result, setResult] = useState<MatchResult | null>(draft?.result ?? null)
  const [learn, setLearn] = useState(draft?.learn ?? false)
  /** Trabajos desplegados; el último es el que se está viendo (el trabajo desde el que se abrió, si está) */
  const [expanded, setExpanded] = useState<readonly string[]>(() => {
    const own = focus && draft?.items.find(item => item.job?.id === focus.id)?.trip.conf
    const before = draft?.expanded ?? []
    return own ? [...before.filter(conf => conf !== own), own] : before
  })
  /** Tarjeta a la que hay que llevar la pantalla */
  const [goTo, setGoTo] = useState<string | null>(expanded.at(-1) ?? null)
  /** Los trabajos de la revisión frente a los de ahora: al seguir una guardada o al corregir uno se buscan otra vez */
  const [sync, setSync] = useState<'fresh' | 'loading' | 'failed'>(draft ? 'loading' : 'fresh')
  /** Un trabajo tuyo abierto encima */
  const [jobOpen, setJobOpen] = useState<{ job: JobRef; conf: string | null } | null>(null)
  const jobState = useRef({ open: false, changed: false })
  const syncTurn = useRef(0)
  const [askRestart, setAskRestart] = useState(false)
  /** El correo para pedir que revisen el pago está abierto encima */
  const [asking, setAsking] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  /** Trabajo del que se está viendo la hoja, con sus fotos */
  const [viewing, setViewing] = useState<{ conf: string; photos: SheetPhoto[] } | null>(null)
  const closed = useRef(false)
  // Hojas de un reporte leído antes de guardar sus fotos: se suben una sola vez al guardarlo
  const proofUploads = useRef(new Map<File, string>())
  useEffect(() => {
    closed.current = false
    return () => { closed.current = true }
  }, [])
  /** Las hojas guardadas con los trabajos: se bajan, se ponen como fotos y se leen solas */
  const [seeding, setSeeding] = useState(() => !draft && (savedPhotos?.length ?? 0) > 0)
  const readRef = useRef<(list?: readonly File[]) => Promise<void>>(async () => {})
  useEffect(() => {
    if (!seeding || !savedPhotos) return
    let active = true
    void loadSavedSheets(savedPhotos).then(found => {
      if (!active) return
      setSeeding(false)
      if (found.length === 0) {
        setError('No se pudieron abrir las hojas guardadas. Toma otra foto del reporte.')
        return
      }
      setFiles(found)
      void readRef.current(found)
    })
    return () => { active = false }
  }, [seeding, savedPhotos])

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
  /** Por qué no se leyó (p. ej. una foto con dos trabajos) */
  const failedError = failed.map(file => reads.get(file)).find(value => value?.status === 'error')?.error ?? null
  const chosen = items.filter(item => item.selected)
  const chosenTotal = chosen.reduce((sum, item) => sum + tripTotal(item.trip), 0)
  const fillCount = compared.filter(({ item, comparison }) => item.selected && comparison?.fill).length
  const readCount = files.filter(file => { const read = reads.get(file); return read && read.status !== 'reading' }).length
  const allRead = items.length > 0 && files.every(file => reads.get(file)?.status === 'ok')
  // Los que se acaban de guardar no faltan, aunque no se hayan podido buscar otra vez
  const savedNow = useMemo(() => new Set(step.kind === 'done' ? step.filled.map(item => item.trip.conf) : []), [step])
  const left = useMemo(() => items.filter(item => needsSaving(item) && !savedNow.has(item.trip.conf)).length, [items, savedNow])

  // Los de Por Hora que se acaban de guardar, para mirar si cumplen lo acordado
  const savedJobs = useMemo(() => items.flatMap(({ trip, job }) => (
    job?.mode === 'hourly' && job.company.id && job.reconciled && savedNow.has(trip.conf)
      ? [{ id: job.id, companyId: job.company.id, companyName: job.company.name, sheets: sheetsOf(trip.conf, files, file => { const read = reads.get(file); return read?.status === 'ok' ? read.sheet : null }) }]
      : []
  )), [items, savedNow, files, reads])

  // La hoja se queda con cada trabajo guardado: con ella se ve después su revisión y va en el correo si se pide
  const kept = useRef(new Set<string>())
  useEffect(() => {
    const fresh = savedJobs.filter(job => job.sheets.length > 0 && !kept.current.has(job.id))
    if (fresh.length === 0) return
    for (const job of fresh) kept.current.add(job.id)
    void keepSheets(fresh)
  }, [savedJobs])

  // Todo lo de la revisión queda guardado en el aparato hasta terminarla
  useEffect(() => {
    if (!result) return
    if (step.kind === 'done' && left === 0) { void clearDraft(); return }
    if (step.kind !== 'review' && step.kind !== 'done') return
    const sheetOf = (file: File) => { const read = reads.get(file); return read?.status === 'ok' ? read.sheet : null }
    void saveDraft({ userId, companyId, companyName, readAt, files, sheets: files.map(sheetOf), items, result, learn, left, expanded: [...expanded] })
  }, [step.kind, left, userId, companyId, companyName, readAt, files, reads, items, result, learn, expanded])

  // Al seguir la revisión (o al cambiar de grupo un trabajo corregido) se vuelve a la tarjeta que estabas viendo
  useEffect(() => {
    if (!goTo || step.kind !== 'review') return
    const frame = requestAnimationFrame(() => {
      document.getElementById(tripCardId(goTo))?.scrollIntoView({ block: 'start' })
      setGoTo(null)
    })
    return () => cancelAnimationFrame(frame)
  }, [goTo, step.kind])

  /** Busca otra vez los trabajos sin leer las fotos: lo que elegiste y confirmaste se queda */
  const refresh = async (current: readonly ReviewItem[]): Promise<void> => {
    const turn = ++syncTurn.current
    const match = await sendJson<MatchResult>('/api/payroll-report/match', 'POST', { trips: current.map(item => item.trip), companyId })
    // Si se pidió otra vez mientras tanto, vale la última
    if (closed.current || turn !== syncTurn.current) return
    if (!match.ok) { setSync('failed'); return }
    setResult(match.data)
    setItems(list => buildReview({ reads: list.map(item => item.read), trips: list.map(item => item.trip), result: match.data, openCompanyId: companyId, before: list }))
    setSync('fresh')
  }
  const retrySync = () => { setSync('loading'); void refresh(items) }

  // La revisión guardada se abre al instante y se pone al día con tus trabajos de ahora
  const refreshRef = useRef(refresh)
  useEffect(() => { refreshRef.current = refresh })
  useEffect(() => { if (draft) void refreshRef.current(draft.items) }, [draft])

  /** Lee las fotos que faltan y busca sus trabajos (`list`: las que se acaban de poner, antes de que se vean) */
  const read = async (list: readonly File[] = files) => {
    const pending = list.filter(file => reads.get(file)?.status !== 'ok')
    const done = new Map([...reads].filter(([file, value]) => list.includes(file) && value.status === 'ok'))
    setError(null)
    setReads(new Map(done))
    setStep({ kind: 'reading' })

    const queue = [...pending]
    const worker = async () => {
      for (let file = queue.shift(); file && !closed.current; file = queue.shift()) {
        const current = file
        // Con la compañía: la foto de cada hoja queda guardada, es la que respalda lo cobrado
        // La foto de un trabajo (cámara con marco) se lee como un solo trabajo
        const response = await sendImages<ReportSheet>('/api/payroll-report/read', 'image', [current], { companyId, ...oneJobField([current]) }, SHEET_PHOTO_SIDE)
        done.set(current, response.ok ? { status: 'ok', sheet: response.data } : { status: 'error', error: response.error })
        if (!closed.current) setReads(new Map(done))
      }
    }
    await Promise.all(Array.from({ length: Math.min(PARALLEL, pending.length) }, worker))
    if (closed.current) return

    const loaded = list.flatMap(file => { const value = done.get(file); return value?.status === 'ok' ? [value.sheet] : [] })
    const found = mergeTrips(loaded).slice(0, REPORT_LIMITS.trips)
    // Con otra hoja más, lo corregido y confirmado en las de antes se conserva
    const trips = keepCorrections(found, items)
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
    const review = buildReview({ reads: found, trips, result: match.data, openCompanyId: companyId, before: items })
    setItems(review)
    if (items.length === 0) setLearn(false)
    if (pending.length > 0 || readAt === 0) setReadAt(new Date().getTime())
    setSync('fresh')
    // El trabajo desde el que se abrió sale desplegado
    const focused = focus && review.find(item => item.job?.id === focus.id)
    if (focused) toggleCard(focused.trip.conf, true)
    setStep({ kind: 'review' })
  }
  useEffect(() => { readRef.current = read })

  /**
   * Las fotos de las hojas que respaldan lo cobrado de Por Pago: las guardadas al
   * leerlas y, de las leídas antes (un reporte a medias de otra versión), se suben ahora
   */
  const sheetProofIds = async () => {
    const sheets = files.flatMap(file => { const value = reads.get(file); return value?.status === 'ok' ? [{ file, proofId: value.sheet.proofId }] : [] })
    const missing = sheets.filter(sheet => !sheet.proofId).map(sheet => sheet.file)
    const uploaded = await uploadProofs(missing, 'report', companyId, proofUploads.current)
    if (!uploaded.ok) return uploaded
    const ids = [...sheets.flatMap(sheet => (sheet.proofId ? [sheet.proofId] : [])), ...uploaded.data]
    return { ok: true as const, data: [...new Set(ids)].slice(0, MAX_SHEET_PROOFS) }
  }

  const apply = async () => {
    if (chosen.length === 0) return
    setSaving(true)
    setError(null)
    // Regla de seguridad: lo de Por Pago queda cobrado solo con la foto de su hoja
    const paysJobs = chosen.some(item => (item.job?.mode ?? item.createIn?.mode) === 'payment')
    const proofIds = paysJobs ? await sheetProofIds() : { ok: true as const, data: [] as string[] }
    if (!proofIds.ok) {
      setSaving(false)
      setError(proofIds.error)
      return
    }
    const response = await sendJson<{ outcomes: ApplyOutcome[] }>('/api/payroll-report/apply', 'POST', {
      // El reporte es de esta compañía: solo se guarda en sus trabajos
      companyId,
      proofIds: proofIds.data,
      items: chosen.map(item => ({
        trip: item.trip,
        mode: item.job?.mode ?? item.createIn?.mode,
        jobId: item.job?.id ?? null,
        link: item.linked,
        companyId: item.job ? null : item.createIn?.companyId,
        // La app llena sola el driving time y la propina que no tenías anotados
        fill: true,
        sameTip: item.confirmed.sameTip === true,
        driveMoved: isDriveMoved(item),
      })),
      learnPlanFor: learn ? result?.plans.map(plan => plan.companyId) : [],
    })
    if (!response.ok) {
      setSaving(false)
      setError(response.error)
      return
    }
    const saved = new Set(response.data.outcomes.flatMap(outcome => (outcome.ok ? [outcome.conf] : [])))
    if (saved.size > 0) {
      onApplied(`${jobsLabel(saved.size)} ${saved.size === 1 ? 'cotejado' : 'cotejados'} con el reporte`)
      // Para seguir con los que faltan: los guardados salen ya como guardados
      await refresh(items)
      if (closed.current) return
    }
    setSaving(false)
    setStep({ kind: 'done', outcomes: response.data.outcomes, filled: items.filter(item => saved.has(item.trip.conf)) })
  }

  const update = (conf: string, patch: Partial<ReviewItem>) => setItems(list => list.map(item => (item.trip.conf === conf ? changeItem(item, patch) : item)))

  function toggleCard(conf: string, open: boolean) {
    setExpanded(list => [...list.filter(other => other !== conf), ...(open ? [conf] : [])])
  }

  const openJob = ({ mode, id }: JobRef, conf: string | null) => {
    jobState.current = { open: true, changed: false }
    setJobOpen({ job: { mode, id }, conf })
  }
  const syncJobs = (conf: string | null) => {
    setSync('loading')
    void refresh(items).then(() => { if (conf && !closed.current) setGoTo(conf) })
  }
  const closeJob = () => {
    const { changed } = jobState.current
    jobState.current = { open: false, changed: false }
    setJobOpen(null)
    if (changed) syncJobs(jobOpen?.conf ?? null)
  }
  const jobChanged = (message: string) => {
    onApplied(message)
    // Lo que se guarda al cerrar el trabajo avisa cuando ya no está abierto
    if (jobState.current.open) jobState.current.changed = true
    else syncJobs(null)
  }

  /** Salir no pierde nada: se avisa para no tener que volver a subir la foto */
  const close = () => {
    if (step.kind === 'review' && left > 0) notify('Tu revisión quedó guardada: ábrela otra vez y sigues donde ibas')
    onClose()
  }

  const openSheet = (conf: string) => {
    const photos = filesWith(conf, files, reads).map((file, i) => ({ id: `${conf}-${i}`, url: URL.createObjectURL(file) }))
    if (photos.length > 0) setViewing({ conf, photos })
  }
  const closeSheet = () => {
    viewing?.photos.forEach(photo => URL.revokeObjectURL(photo.url))
    setViewing(null)
  }

  /** Otro trabajo del que habla la auditoría: el tuyo o, si no está en la app, lo que dice la hoja */
  const viewTrip = (conf: string) => {
    const job = items.find(item => item.trip.conf === conf)?.job
    if (job) openJob(job, null)
    else openSheet(conf)
  }

  const filled = step.kind === 'done' ? step.filled : []
  // La hoja se enseña solo en el trabajo con el que se coteja, no en uno que todavía estás eligiendo
  const openItem = jobOpen ? compared.find(({ item }) => item.job?.id === jobOpen.job.id) : undefined

  let footer: React.ReactNode
  if (step.kind === 'review') {
    footer = (
      <>
        <button type="button" onClick={close} disabled={saving} className={ghostButton}>Cerrar</button>
        <button type="button" onClick={apply} disabled={saving || sync !== 'fresh' || chosen.length === 0} className={primaryButton} style={{ backgroundColor: PAY_ACCENT }}>
          {saving || sync === 'loading' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
          {saving ? 'Guardando…' : sync === 'loading' ? 'Comparando…' : `Guardar pago${chosen.length > 0 ? ` (${chosen.length})` : ''}`}
        </button>
      </>
    )
  } else if (step.kind === 'done') {
    footer = left > 0 ? (
      <>
        <button type="button" onClick={onClose} className={ghostButton}>Listo</button>
        <button type="button" onClick={() => setStep({ kind: 'review' })} className={primaryButton} style={{ backgroundColor: PAY_ACCENT }}>Seguir con {left === 1 ? 'el que falta' : `los ${left} que faltan`}</button>
      </>
    ) : <button type="button" onClick={onClose} className={primaryButton} style={{ backgroundColor: PAY_ACCENT }}><Check className="h-4 w-4" />Listo</button>
  } else if (step.kind === 'pick' && files.length > 0) {
    footer = (
      <button type="button" onClick={() => void read()} className={primaryButton} style={{ backgroundColor: PAY_ACCENT }}>
        {allRead ? 'Volver a la revisión' : <><ScanText className="h-4 w-4" />Leer y comparar · {photosLabel(files.length)}</>}
      </button>
    )
  }

  return (
    <BottomSheet
      title={focus ? 'Llenar con el reporte de pago' : 'Comparar reporte de pago'}
      subtitle={focus?.jobNumber ? `${companyName} · ${focusName}` : companyName}
      stacked={stacked}
      // Con la hoja abierta encima, Escape cierra la foto y no la revisión
      onClose={viewing ? closeSheet : close}
      onBack={step.kind === 'review' ? () => setStep({ kind: 'pick' }) : undefined}
      footer={footer}
      // Con un trabajo abierto encima, Escape es de esa ventana
      locked={saving || asking || jobOpen !== null}
      wide
    >
      {step.kind === 'pick' && (
        <div className="space-y-4">
          {offer && (
            <button type="button" onClick={onResume} className="flex w-full items-center gap-3 rounded-xl bg-brand-soft px-3.5 py-3 text-left touch-manipulation">
              <History className="h-5 w-5 flex-shrink-0 text-brand" />
              <span className="min-w-0 flex-1">
                <span className="block text-[14px] font-semibold text-ink">Seguir con la revisión guardada</span>
                <span className="block text-[12px] text-ink-2">{offer.companyName} · {draftLabel({ total: offer.items.length, left: offer.left })} · {readAtLabel(offer.readAt)}. Si lees otro reporte aquí, la reemplaza.</span>
              </span>
              <ChevronRight className="h-4 w-4 flex-shrink-0 text-brand" />
            </button>
          )}
          <ol className="space-y-2">
            {[
              `Toma una foto de cada trabajo ${hint ?? `del reporte de ${companyName}`}, con el teléfono de lado: la cámara te dice cuándo está bien.`,
              'La app busca cada trabajo por su número (Conf#), en Por Hora y en Por Pago, y lo llena con lo que dice la hoja.',
              'Antes de guardar lo audita: si pagaron de menos, te pide confirmarlo con la hoja.',
            ].map((text, i) => (
              <li key={text} className="flex items-start gap-2.5 text-[13px] leading-relaxed text-ink">
                <span className="mt-0.5 flex h-5 w-5 flex-shrink-0 items-center justify-center rounded-full bg-brand-soft text-[11px] font-bold text-brand">{i + 1}</span>
                {text}
              </li>
            ))}
          </ol>
          {seeding && (
            <p className="flex items-center gap-2 rounded-xl bg-brand-soft px-3.5 py-3 text-[13px] font-semibold text-ink" aria-live="polite">
              <FileScan className="h-4 w-4 flex-shrink-0 text-brand" />Abriendo las hojas del reporte que se guardaron con tus trabajos…
            </p>
          )}
          <PhotoPicker
            files={files}
            max={REPORT_LIMITS.sheets}
            title="Tomar foto de cada trabajo"
            hint="Un trabajo por foto, con el teléfono de lado"
            moreTitle="Otro trabajo"
            icon={<FileScan className="h-5 w-5" />}
            camera
            jobFrame
            fullSheet
            cameraHint="Toda la hoja, derecha y con buena luz"
            maxSide={SHEET_PHOTO_SIDE}
            onChange={picked => { setFiles(picked); setError(null) }}
          />
          {error && <ErrorBox text={error} />}
          {onManual && <ManualEntryButton title="Escribirlo a mano" hint="Eliges el trabajo, escribes lo que te pagaron y tomas la foto del reporte" onClick={onManual} />}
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
            <div className="text-[16px] font-bold text-ink">{readCount < files.length ? `Leyendo tu reporte · ${readCount} de ${photosLabel(files.length)}` : 'Buscando cada trabajo por su número…'}</div>
            <div className="mt-1 text-[12px] text-ink-2">Cada hoja se lee dos veces para comparar las lecturas. No cierres esta ventana</div>
          </div>
          <div className="h-2 w-full max-w-xs overflow-hidden rounded-full bg-ink/[0.08]">
            <div className="h-full rounded-full bg-brand-gradient transition-[width] duration-500" style={{ width: `${Math.max(6, (readCount / Math.max(1, files.length)) * 100)}%` }} />
          </div>
        </div>
      )}

      {step.kind === 'review' && result && (
        <div className="space-y-5">
          {askRestart ? (
            <Notice tone="warn" icon={<CircleAlert className="h-4 w-4" />}>
              <b>¿Borrar esta revisión y leer otro reporte?</b> Lo que ya guardaste en tus trabajos no cambia.
              <span className="mt-2 flex gap-2">
                <button type="button" onClick={onRestart} className="rounded-lg bg-amber-800 px-3 py-2 font-semibold text-white touch-manipulation">Sí, leer otro</button>
                <button type="button" onClick={() => setAskRestart(false)} className="rounded-lg px-3 py-2 font-semibold hover:bg-amber-100 touch-manipulation">No, seguir con esta</button>
              </span>
            </Notice>
          ) : (
            <div className="flex items-center justify-between gap-3 text-[12px] text-ink-2">
              <span className="min-w-0">Leído {readAtLabel(readAt)}. Puedes salir y volver: no se pierde.</span>
              <button type="button" onClick={() => setAskRestart(true)} className="flex-shrink-0 py-1 font-semibold text-ink underline underline-offset-2 touch-manipulation">Leer otro</button>
            </div>
          )}
          {sync === 'failed' && (
            <Notice tone="warn" icon={<CircleAlert className="h-4 w-4" />}>
              No se pudo comparar con tus trabajos de ahora, así que todavía no se puede guardar.{' '}
              <button type="button" onClick={retrySync} className="inline-flex items-center gap-1 font-semibold underline underline-offset-2"><RotateCcw className="h-3 w-3" />Intentar otra vez</button>
            </Notice>
          )}
          <section className="card-night rounded-2xl p-4">
            <div className="text-[12px] font-semibold text-white/80">Te pagaron en {jobsLabel(items.length)}</div>
            <div className="mt-0.5 text-[32px] font-bold leading-none tabular-nums">{formatCurrency(totals.paid)}</div>
            {totals.comparedCount > 0 && (
              <div className="mt-3 border-t border-white/20 pt-3">
                {/* Los que no están en la app no tienen con qué compararse: no entran en la diferencia */}
                {totals.comparedCount < items.length && <div className="mb-1.5 text-[12px] font-semibold text-white/80">{totals.comparedCount === 1 ? 'En el que tienes en la app' : `En los ${totals.comparedCount} que tienes en la app`}{totals.unreadCount > 0 ? ` y se ley${totals.comparedCount === 1 ? 'ó' : 'eron'} bien` : ''}</div>}
                <div className={`grid gap-2 tabular-nums ${totals.comparedCount < items.length ? 'grid-cols-3' : 'grid-cols-2'}`}>
                  <SummaryFigure label="Tienes anotado" value={formatCurrency(totals.registered)} />
                  {totals.comparedCount < items.length && <SummaryFigure label="Te pagaron" value={formatCurrency(totals.compared)} />}
                  <SummaryFigure {...differenceFigure(totals)} />
                </div>
              </div>
            )}
          </section>

          <AuditSummary totals={totals} unknown={items.length - totals.comparedCount - totals.unreadCount}>
            <>
              {controls.map(control => <ControlNotice key={`${control.period?.start ?? 'total'}-${control.printed}`} control={control} />)}
              {failed.length > 0 && (
                <Notice tone="warn" icon={<CircleAlert className="h-4 w-4" />}>
                  {failed.length === 1 ? 'Una foto no se pudo leer' : `${failed.length} fotos no se pudieron leer`}{failedError ? `: ${failedError}` : '.'}{' '}
                  <button type="button" onClick={() => void read()} className="inline-flex items-center gap-1 font-semibold underline underline-offset-2"><RotateCcw className="h-3 w-3" />Leer otra vez</button>
                </Notice>
              )}
              {unread > 0 && (
                <Notice tone="warn" icon={<CircleAlert className="h-4 w-4" />}>
                  {unread === 1 ? 'Un viaje no se leyó' : `${unread} viajes no se leyeron`}: no se ve su número (Conf#). Toma otra foto de ese trabajo.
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
                      reportCompany={companyName}
                      taken={taken}
                      open={expanded.includes(item.trip.conf)}
                      onOpenChange={open => toggleCard(item.trip.conf, open)}
                      onChange={patch => update(item.trip.conf, patch)}
                      onViewSheet={() => openSheet(item.trip.conf)}
                      onViewJob={job => openJob(job, item.trip.conf)}
                      onViewTrip={viewTrip}
                    />
                  ))}
                </div>
              </section>
            )
          })}

          <AbsentList jobs={result.absent} onView={job => openJob(job, null)} />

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
              <span>Al guardar, la app llena {chosen.length === 1 ? 'el trabajo marcado' : `los ${chosen.length} trabajos marcados`} con lo que dice el reporte y {chosen.length === 1 ? 'queda' : 'quedan'} con lo que te pagan: {formatCurrency(chosenTotal)}.{fillCount > 0 ? ` En ${jobsLabel(fillCount)} también anota el driving time o la propina que no tenías.` : ''}{totals.pending > 0 ? ` ${totals.pending === 1 ? 'El que falta' : `Los ${totals.pending} que faltan`} por confirmar no se ${totals.pending === 1 ? 'guarda' : 'guardan'}.` : ''}</span>
            </p>
          )}
          {error && <ErrorBox text={error} />}
        </div>
      )}

      {jobOpen && <ReportJobWindow job={jobOpen.job} sheet={openItem ? sheetPayOf(openItem) : null} onClose={closeJob} onChanged={jobChanged} />}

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
          <ReviewAsk jobs={savedJobs} onOpenChange={setAsking} onAsked={() => onApplied('Revisión pedida por correo')} />
        </div>
      )}
    </BottomSheet>
  )
}
