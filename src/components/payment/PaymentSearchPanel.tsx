'use client'

import { useEffect, useState, type ReactNode } from 'react'
import { ArrowRightLeft, Banknote, ChevronDown, ChevronRight, Download, Loader2, Lock, Pencil, Search, SearchX, SlidersHorizontal, User, X } from 'lucide-react'
import { formatCurrency, getFloridaDateString } from '@/lib/utils'
import { formatHM, shownColor, withAlpha } from '@/lib/display'
import { formatKeyLong, formatKeyShort } from '@/lib/report-format'
import { addDaysToKey, dateKeyToUTC } from '@/lib/companies'
import {
  isCoveredByDayPay, isEndPending, jobExtras, jobPay, jobTitle, methodLabel, PAYMENT_METHODS, ratePerHour, vehicleLabel, VEHICLES, viewEarned, viewTotals,
  type PaymentJob, type PaymentMethod,
} from '@/lib/payment-jobs'
import { useTipsView } from '@/hooks/useTipsView'
import {
  activeFilterCount, EMPTY_SEARCH, JOB_SORTS, jobSearchParams, NO_COMPANY, parseJobSearch, searchWords,
  type JobSearch, type JobSort,
} from '@/lib/payment-search'
import type { PayCompany } from '@/lib/pay-companies'
import { MAX_MOVE } from '@/lib/move-to-hourly'
import { useJobPages } from '@/hooks/useJobPages'
import { LoadMore } from '@/components/ui/LoadMore'
import { floridaDateKey } from './data'
import { jobHoursLabel, METHOD_ICONS, PendingPill, RateBadge } from './shared'
import { JobStatusPill } from './JobStatus'
import { TripBadge } from '../TripSection'
import { RepeatBadge } from '@/components/ui/RepeatBadge'
import { RepeatStars } from '@/components/ui/RepeatStars'
import { openClientHistory } from '@/components/history/open-history'
import { tipTimesLabel, tripsLabel } from '@/lib/client-history'
import { nameKey } from '@/lib/repeat-clients'

// Pestaña "Buscar" del modo por pago: encuentra trabajos por texto (el
// pasajero, la descripción, la dirección, el número…; cada palabra en cualquier
// orden), fechas, compañía, cobro, método, vehículo, propina y monto, y muestra
// cada uno con todos sus detalles. Si lo buscado es el nombre de un cliente que
// repites, arriba va su tarjeta con sus viajes y propinas (abre su historial), y
// cada viaje lleva sus estrellas y la propina de ese viaje, que explota. Lo
// encontrado se puede exportar tal cual a CSV.

type Period = 'all' | 'month' | 'last_month' | '30d' | 'year' | 'custom'

const PERIODS: { value: Period; label: string }[] = [
  { value: 'all', label: 'Todo' },
  { value: 'month', label: 'Este mes' },
  { value: 'last_month', label: 'Mes pasado' },
  { value: '30d', label: '30 días' },
  { value: 'year', label: 'Este año' },
  { value: 'custom', label: 'Elegir fechas' },
]

const DAY_SHORT = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb']
const MONTH_SHORT = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic']
/** Lo mismo en inglés: la app en inglés lo usa (data-en); «mar 26» solo no dice si es martes o marzo */
const DAY_SHORT_EN = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const MONTH_SHORT_EN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
/** Resultados por página (llegan más al bajar) */
const PAGE = 25
const STORAGE_KEY = 'meditron_pay_search'
const TYPE_DELAY = 300

interface SearchState {
  search: JobSearch
  period: Period
}

function periodRange(period: Period, today: string, custom: { from: string; to: string }): { from: string; to: string } {
  const monthStart = `${today.slice(0, 7)}-01`
  switch (period) {
    case 'month':
      return { from: monthStart, to: today }
    case 'last_month': {
      const lastDay = addDaysToKey(monthStart, -1)
      return { from: `${lastDay.slice(0, 7)}-01`, to: lastDay }
    }
    case '30d':
      return { from: addDaysToKey(today, -29), to: today }
    case 'year':
      return { from: `${today.slice(0, 4)}-01-01`, to: today }
    case 'custom':
      // Si quedaron al revés, se buscan igual
      return custom.from && custom.to && custom.from > custom.to ? { from: custom.to, to: custom.from } : custom
    default:
      return { from: '', to: '' }
  }
}

// La búsqueda se recuerda mientras la app está abierta (al cambiar de pestaña)
function loadState(): SearchState {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY)
    if (raw) {
      const params = new URLSearchParams(raw)
      const period = PERIODS.find(p => p.value === params.get('p'))?.value ?? 'all'
      return { search: parseJobSearch(params), period }
    }
  } catch { /* sin almacenamiento */ }
  return { search: EMPTY_SEARCH, period: 'all' }
}

function saveState(state: SearchState) {
  try {
    const params = jobSearchParams(state.search)
    params.set('p', state.period)
    sessionStorage.setItem(STORAGE_KEY, params.toString())
  } catch { /* sin almacenamiento */ }
}

function toggle<T>(list: T[], value: T): T[] {
  return list.includes(value) ? list.filter(v => v !== value) : [...list, value]
}

function parseMoney(value: string): number | null {
  if (value.trim() === '') return null
  const n = Number.parseFloat(value)
  return Number.isFinite(n) && n >= 0 ? n : null
}

/** Marca lo buscado dentro del texto: cada palabra, donde esté */
function highlight(text: string, query: string): ReactNode {
  const words = searchWords(query).map(word => word.toLowerCase())
  if (words.length === 0) return text
  const lower = text.toLowerCase()
  const marks: [number, number][] = []
  for (const word of words) {
    for (let at = lower.indexOf(word); at >= 0; at = lower.indexOf(word, at + word.length)) marks.push([at, at + word.length])
  }
  if (marks.length === 0) return text
  // Por orden y sin encimarse
  marks.sort((a, b) => a[0] - b[0])
  const merged: [number, number][] = []
  for (const [start, end] of marks) {
    const last = merged[merged.length - 1]
    if (last && start <= last[1]) last[1] = Math.max(last[1], end)
    else merged.push([start, end])
  }
  const parts: ReactNode[] = []
  let from = 0
  for (const [start, end] of merged) {
    if (start > from) parts.push(text.slice(from, start))
    parts.push(<mark key={start} className="rounded-sm bg-yellow-200/80 px-0.5 text-inherit">{text.slice(start, end)}</mark>)
    from = end
  }
  parts.push(text.slice(from))
  return parts
}

/** Sin tildes y en minúsculas, para comparar nombres */
const plainText = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()

/** Tarjetas de cliente arriba de los resultados, como máximo */
const MAX_CLIENTS = 3

/** Un cliente que repites encontrado por su nombre: el más reciente de sus trabajos encontrados */
interface FoundClient {
  readonly key: string
  readonly name: string
  readonly job: PaymentJob
}

/**
 * Los clientes que repites (2 viajes o más) cuyo nombre trae todas las
 * palabras buscadas, uno por persona y compañía (nunca se juntan compañías)
 */
function foundClients(jobs: readonly PaymentJob[], query: string): FoundClient[] {
  const words = searchWords(query).map(plainText)
  if (words.length === 0) return []
  const found: FoundClient[] = []
  const seen = new Set<string>()
  for (const job of jobs) {
    if ((job.clientTrips ?? 0) < 2) continue
    const name = [job.fare?.passenger, job.client].find(text => text && words.every(word => plainText(text).includes(word)))?.trim()
    const person = name ? nameKey(name) : null
    if (!name || !person) continue
    const key = `${job.companyId ?? ''}|${person}`
    if (seen.has(key)) continue
    seen.add(key)
    found.push({ key, name, job })
    if (found.length >= MAX_CLIENTS) break
  }
  return found
}

/** El cliente buscado: sus estrellas, sus viajes y sus propinas en esa compañía; tocarla abre su historial */
function ClientCard({ client }: { readonly client: FoundClient }) {
  const { job } = client
  const trips = job.clientTrips ?? 0
  const tips = job.clientTips ?? 0
  const tipTotal = job.clientTipTotal ?? 0
  return (
    <button
      type="button"
      onClick={() => openClientHistory({ kind: 'job', id: job.id })}
      data-search-client={trips}
      aria-haspopup="dialog"
      className="block w-full rounded-2xl bg-amber-50 p-3.5 text-left shadow-sm ring-1 ring-amber-300 transition-transform touch-manipulation active:scale-[0.99]"
    >
      <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <RepeatStars count={trips} size="md" labelled={false} />
        <span className="text-[12px] font-extrabold uppercase tracking-wide text-amber-800">Cliente repetido</span>
      </span>
      <span className="mt-1 block break-words text-[17px] font-bold leading-snug text-ink notranslate" translate="no">{client.name}</span>
      <span className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-[13px] font-semibold text-ink-2">
        <span>{tripsLabel(trips)}</span>
        {job.company && (
          <span className="inline-flex items-center gap-1">
            <span aria-hidden>·</span>
            <span className="h-2 w-2 rounded-full" style={{ backgroundColor: shownColor(job.company.color) }} aria-hidden />
            {job.company.name}
          </span>
        )}
      </span>
      {tips > 0 && (
        <span className="mt-2 flex flex-wrap items-center gap-2">
          <span data-search-client-tips={tipTotal} className="inline-flex items-center gap-1 rounded-full bg-emerald-500/[0.14] px-2.5 py-0.5 text-[14px] font-extrabold tabular-nums text-emerald-700 ring-1 ring-emerald-500/40">
            <Banknote className="h-4 w-4" aria-hidden />
            {formatCurrency(tipTotal)}
          </span>
          <span className="text-[13px] font-bold text-emerald-800">{tipTimesLabel(tips)}</span>
        </span>
      )}
      <span className="mt-2 inline-flex items-center gap-0.5 text-[14px] font-bold text-brand">
        Ver sus viajes <ChevronRight className="h-4 w-4" aria-hidden />
      </span>
    </button>
  )
}

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`
}

// ── Piezas ────────────────────────────────────────────────────────────────────

interface ChipProps {
  readonly active: boolean
  readonly onClick: () => void
  readonly children: ReactNode
  readonly color?: string
  readonly muted?: boolean
}

function Chip({ active, onClick, children, color, muted = false }: ChipProps) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-3 py-1.5 text-[12px] font-semibold transition-colors touch-manipulation ${
        active
          ? 'border-brand bg-brand-gradient text-white'
          : `border-ink/[0.16] bg-white text-ink hover:bg-ink/[0.05] ${muted ? 'opacity-60' : ''}`
      }`}
    >
      {color && <span className="h-2 w-2 flex-shrink-0 rounded-full ring-1 ring-white/60" style={{ backgroundColor: color }} aria-hidden />}
      {children}
    </button>
  )
}

function FilterGroup({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  return (
    <div>
      <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-ink-2">{label}</div>
      <div className="flex flex-wrap gap-1.5">{children}</div>
    </div>
  )
}

function Detail({ label, children, wide = false }: { readonly label: string; readonly children: ReactNode; readonly wide?: boolean }) {
  return (
    <div className={wide ? 'col-span-2 sm:col-span-3' : ''}>
      <dt className="text-[10px] font-semibold uppercase tracking-wide text-ink-3">{label}</dt>
      <dd className="mt-0.5 text-[13px] text-ink">{children}</dd>
    </div>
  )
}

const empty = <span className="text-[#c4c4c0]">—</span>

interface ResultCardProps {
  readonly job: PaymentJob
  readonly query: string
  /** Muestra todos los detalles debajo ("Ver todos los detalles") */
  readonly open: boolean
  readonly averageRate?: number
  /** Abre el trabajo en su ventana (la misma de Trabajos y Cobros) */
  readonly onOpen: (job: PaymentJob) => void
}

function ResultCard({ job, query, open, averageRate, onOpen }: ResultCardProps) {
  // Con o sin la propina cash, como diga el interruptor (la propina sale aparte en los detalles)
  const earned = viewEarned(job, useTipsView() === 'with')
  const refunded = jobExtras(job)
  const rate = ratePerHour(earned, job.duration)
  const covered = isCoveredByDayPay(job)
  const title = jobTitle(job)
  // El pasajero, si la tarjeta muestra otro nombre (la descripción): por él también se encuentra
  const passenger = job.fare?.passenger?.trim() || null
  const date = dateKeyToUTC(job.date)
  const pending = job.paymentStatus === 'pending'

  return (
    <article data-search-job={job.id} className={`overflow-hidden rounded-xl border bg-white shadow-sm transition-shadow ${open ? 'border-ink/[0.18] shadow-md' : 'border-ink/[0.09]'}`}>
      <button type="button" onClick={() => onOpen(job)} aria-haspopup="dialog" className="flex w-full items-stretch gap-3 p-3 text-left hover:bg-ink/[0.02] touch-manipulation">
        {/* Fecha */}
        <div className="flex w-[46px] flex-shrink-0 flex-col items-center justify-center rounded-lg bg-ink/[0.05] py-1 leading-none">
          <span data-en={DAY_SHORT_EN[date.getUTCDay()]} className="text-[10px] font-semibold uppercase text-ink-2">{DAY_SHORT[date.getUTCDay()]}</span>
          <span className="mt-0.5 text-[19px] font-bold tabular-nums text-ink">{date.getUTCDate()}</span>
          <span data-en={`${MONTH_SHORT_EN[date.getUTCMonth()]} ${String(date.getUTCFullYear()).slice(2)}`} className="mt-0.5 text-[10px] text-ink-2">{MONTH_SHORT[date.getUTCMonth()]} {String(date.getUTCFullYear()).slice(2)}</span>
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex items-start gap-1.5">
            {job.company && <span className="mt-[5px] h-2.5 w-2.5 flex-shrink-0 rounded-full" style={{ backgroundColor: shownColor(job.company.color) }} aria-hidden />}
            {/* Las estrellas y la propina de este viaje al lado del nombre (explotan al verse) */}
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-1.5 gap-y-0.5">
              <span className="line-clamp-2 min-w-0 break-words text-[14px] font-semibold text-ink">{highlight(title, query)}</span>
              <RepeatBadge target={{ kind: 'job', id: job.id }} trips={job.clientTrips} tip={job.tip} tipLabel="Propina de este viaje" boomKey={`search:${query.trim().toLowerCase()}:${job.id}`} />
              {pending && <PendingPill small />}
            </div>
          </div>
          {passenger && passenger !== title && (
            <div className="mt-0.5 flex min-w-0 items-center gap-1 text-[12px] text-ink-2">
              <User className="h-3 w-3 flex-shrink-0" aria-hidden />
              <span className="truncate">{highlight(passenger, query)}</span>
            </div>
          )}
          <div className="mt-0.5 text-[12px] tabular-nums text-ink-2">
            <span className="mr-1.5 inline-flex align-[1px]"><JobStatusPill closed={job.closedAt !== null} small /></span>
            {jobHoursLabel(job)}{isEndPending(job) ? '' : ` · ${formatHM(job.duration)}`}
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-1">
            {job.company && job.company.name !== title && (
              <span className="rounded-md px-1.5 py-0.5 text-[10px] font-semibold" style={{ backgroundColor: withAlpha(job.company.color, 0.1), color: shownColor(job.company.color) }}>
                {highlight(job.company.name, query)}
              </span>
            )}
            {job.jobNumber && (
              <span className="rounded-md bg-brand px-1.5 py-0.5 font-mono text-[10px] font-semibold text-white">#{highlight(job.jobNumber, query)}</span>
            )}
            {job.vehicle && <span className="rounded-md bg-ink/[0.06] px-1.5 py-0.5 text-[10px] text-ink-2">{vehicleLabel(job.vehicle)}</span>}
            {job.paymentMethod && (
              <span className="inline-flex items-center gap-1 rounded-md bg-ink/[0.06] px-1.5 py-0.5 text-[10px] text-ink-2">
                {METHOD_ICONS[job.paymentMethod]}
                {methodLabel(job.paymentMethod)}
              </span>
            )}
            <TripBadge trip={job} className="rounded-md bg-ink/[0.06] px-1.5 py-0.5 text-[10px] text-ink" />
          </div>
        </div>

        <div className="flex flex-shrink-0 flex-col items-end justify-between gap-1">
          <span className={`text-[16px] font-bold tabular-nums ${earned > 0 ? 'text-emerald-600' : 'text-ink-3'}`}>{formatCurrency(earned)}</span>
          {earned === 0 ? (
            <span className="rounded-md bg-ink/[0.06] px-1.5 py-0.5 text-[10px] font-semibold text-ink-2">{covered ? 'Día ya pagado' : 'Sin pago'}</span>
          ) : !isEndPending(job) && (
            <RateBadge rate={rate} average={averageRate} />
          )}
          <ChevronRight className="h-4 w-4 text-ink-3" aria-hidden />
        </div>
      </button>

      {/* Todos los detalles */}
      {open && (
        <div className="border-t border-ink/[0.08] bg-canvas px-3 py-3 animate-card-in">
          <dl className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3">
            <Detail label="Fecha">{formatKeyLong(job.date)}</Detail>
            <Detail label="Horario"><span className="tabular-nums">{jobHoursLabel(job)}</span></Detail>
            <Detail label="Duración"><span className="tabular-nums">{isEndPending(job) ? 'en curso' : formatHM(job.duration)}</span></Detail>
            <Detail label="Compañía">
              {job.company ? (
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full" style={{ backgroundColor: shownColor(job.company.color) }} aria-hidden />
                  {highlight(job.company.name, query)}
                </span>
              ) : 'Sin compañía'}
            </Detail>
            <Detail label={job.company ? 'Descripción' : 'Cliente'}>{job.client ? highlight(job.client, query) : empty}</Detail>
            {passenger && passenger !== job.client && <Detail label="Pasajero">{highlight(passenger, query)}</Detail>}
            <Detail label="Trabajo #">{job.jobNumber ? <span className="font-mono font-semibold">{highlight(job.jobNumber, query)}</span> : empty}</Detail>
            <Detail label="Vehículo">{job.vehicle ? highlight(vehicleLabel(job.vehicle) ?? job.vehicle, query) : empty}</Detail>
            <Detail label="Pago"><span className="tabular-nums">{covered ? 'Día ya pagado' : formatCurrency(jobPay(job))}</span></Detail>
            <Detail label="Propina"><span className="tabular-nums">{job.tip > 0 ? formatCurrency(job.tip) : empty}</span></Detail>
            <Detail label="Ganado"><span className="font-bold tabular-nums text-emerald-600">{formatCurrency(earned)}</span></Detail>
            {refunded > 0 && <Detail label="Te devuelven"><span className="tabular-nums">{formatCurrency(refunded)} <span className="text-ink-3">tolls, parking…</span></span></Detail>}
            <Detail label="Por hora"><span className="tabular-nums">{earned > 0 ? `${formatCurrency(rate)}/h` : empty}</span></Detail>
            <Detail label="Cómo te pagaron">
              {job.paymentMethod ? (
                <span className="inline-flex items-center gap-1">{METHOD_ICONS[job.paymentMethod]}{methodLabel(job.paymentMethod)}</span>
              ) : empty}
            </Detail>
            <Detail label="Estado">
              {pending ? (
                <span className="font-semibold text-amber-700">Por cobrar</span>
              ) : (
                <span className="font-semibold text-emerald-700">Cobrado{job.paidAt ? ` el ${formatKeyShort(floridaDateKey(job.paidAt))}` : ''}</span>
              )}
            </Detail>
            {job.notes && (
              <Detail label="Notas" wide>
                <span className="whitespace-pre-wrap">{highlight(job.notes, query)}</span>
              </Detail>
            )}
          </dl>
          <div className="mt-3 flex justify-end">
            <button
              type="button"
              onClick={() => onOpen(job)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-brand px-3 py-2 text-[13px] font-semibold text-white hover:bg-brand-dark touch-manipulation"
            >
              <Pencil className="h-3.5 w-3.5" /> Abrir y editar
            </button>
          </div>
        </div>
      )}
    </article>
  )
}

// ── Panel ─────────────────────────────────────────────────────────────────────

interface PaymentSearchPanelProps {
  /** Compañía que se ve: la búsqueda empieza en ella (NO_COMPANY = sin compañía); null = todas */
  readonly scope: string | null
  readonly refreshKey: number
  readonly companies: PayCompany[] | null | undefined
  readonly averageRate?: number
  /** Texto con el que se llega desde la búsqueda rápida de Trabajos */
  readonly initialQuery?: string
  readonly onOpen: (job: PaymentJob) => void
  /** Pasar los trabajos encontrados a Por Hora */
  readonly onMove?: (jobs: PaymentJob[]) => void
}

export function PaymentSearchPanel({ scope, refreshKey, companies, averageRate, initialQuery, onOpen, onMove }: PaymentSearchPanelProps) {
  const today = getFloridaDateString()
  const [state, setState] = useState<SearchState>(() => {
    const saved = loadState()
    const search = {
      ...saved.search,
      ...(initialQuery === undefined ? {} : { q: initialQuery }),
      // Solo la compañía elegida; otras se suman a propósito en los filtros
      ...(scope ? { companyIds: [scope] } : {}),
    }
    return { ...saved, search }
  })
  // Lo que se está escribiendo (texto y montos): se aplica al dejar de escribir
  const [draft, setDraft] = useState(() => ({
    q: state.search.q,
    min: state.search.min === null ? '' : String(state.search.min),
    max: state.search.max === null ? '' : String(state.search.max),
  }))
  // La compañía elegida no abre los filtros (ya se sabe cuál es)
  const [filtersOpen, setFiltersOpen] = useState(() => activeFilterCount({ ...state.search, companyIds: [] }) > 0)
  const [expandAll, setExpandAll] = useState(false)
  // Cargando lo que falta para pasarlo a Por Hora (de la búsqueda `key`)
  const [moveLoad, setMoveLoad] = useState<{ key: string; status: 'loading' | 'failed' } | null>(null)
  const apply = (change: (prev: SearchState) => SearchState) => {
    setState(prev => {
      const next = change(prev)
      saveState(next)
      return next
    })
  }
  const patch = (values: Partial<JobSearch>) => apply(prev => ({ ...prev, search: { ...prev.search, ...values } }))

  useEffect(() => {
    const values = { q: draft.q.trim(), min: parseMoney(draft.min), max: parseMoney(draft.max) }
    const id = setTimeout(() => {
      setState(prev => {
        if (prev.search.q === values.q && prev.search.min === values.min && prev.search.max === values.max) return prev
        const next = { ...prev, search: { ...prev.search, ...values } }
        saveState(next)
        return next
      })
    }, TYPE_DELAY)
    return () => clearTimeout(id)
  }, [draft])

  const { search, period } = state
  const range = periodRange(period, today, { from: search.from, to: search.to })
  const effective: JobSearch = { ...search, ...range }
  const query = jobSearchParams(effective).toString()
  // Por páginas: los primeros resultados enseguida y más al bajar
  const pages = useJobPages(`/api/payment/jobs?${query}${query ? '&' : ''}r=${refreshKey}`, PAGE)
  const { jobs, loading } = pages
  const totals = pages.totals
  const found = pages.found ?? jobs.length
  // Lo ganado con o sin la propina cash, como diga el interruptor (las propinas salen aparte)
  const withTips = useTipsView() === 'with'
  const earnedView = totals ? viewTotals(totals, withTips) : null
  const moveCount = Math.min(found, MAX_MOVE)
  // Lo buscado es el nombre de un cliente que repites: su tarjeta va arriba
  const clients = search.qNumber ? [] : foundClients(jobs, search.q)
  const moving = moveLoad?.key === query ? moveLoad.status : 'idle'

  // Pasar a Por Hora todo lo encontrado: primero se carga lo que falta de la lista
  const startMove = async () => {
    if (!onMove || moving === 'loading') return
    const key = query
    setMoveLoad({ key, status: 'loading' })
    try {
      const all = pages.hasMore ? await pages.loadAll(MAX_MOVE) : jobs.slice(0, MAX_MOVE)
      setMoveLoad(null)
      onMove(all)
    } catch {
      setMoveLoad({ key, status: 'failed' })
    }
  }
  const filterCount = activeFilterCount(search)
  const companyList = companies ?? []
  const companyName = (id: string) => (id === NO_COMPANY ? 'Sin compañía' : companyList.find(c => c.id === id)?.name ?? 'Compañía')

  const choosePeriod = (value: Period) => {
    apply(prev => {
      if (value !== 'custom' || prev.search.from || prev.search.to) return { ...prev, period: value }
      // Al elegir fechas se empieza por el mes actual
      return { period: value, search: { ...prev.search, from: `${today.slice(0, 7)}-01`, to: today } }
    })
  }

  const clearText = () => {
    setDraft(prev => ({ ...prev, q: '' }))
    patch({ q: '' })
  }

  const clearAmounts = () => {
    setDraft(prev => ({ ...prev, min: '', max: '' }))
    patch({ min: null, max: null })
  }

  const clearAll = () => {
    setDraft({ q: '', min: '', max: '' })
    apply(prev => ({ period: 'all', search: { ...EMPTY_SEARCH, sort: prev.search.sort } }))
  }

  // Lo que está filtrando, con su "x" para quitarlo
  const active: { key: string; label: ReactNode; remove: () => void }[] = []
  if (search.q) active.push({ key: 'q', label: `“${search.q}”`, remove: clearText })
  if (period !== 'all') {
    let label = PERIODS.find(p => p.value === period)?.label ?? ''
    if (period === 'custom') {
      if (range.from && range.to) label = `${formatKeyShort(range.from)} – ${formatKeyShort(range.to)}`
      else if (range.from) label = `Desde ${formatKeyShort(range.from)}`
      else if (range.to) label = `Hasta ${formatKeyShort(range.to)}`
    }
    active.push({ key: 'period', label, remove: () => apply(prev => ({ ...prev, period: 'all' })) })
  }
  if (search.status !== 'all') {
    active.push({ key: 'status', label: search.status === 'paid' ? 'Cobrados' : 'Por cobrar', remove: () => patch({ status: 'all' }) })
  }
  for (const id of search.companyIds) {
    active.push({ key: `c:${id}`, label: companyName(id), remove: () => patch({ companyIds: search.companyIds.filter(c => c !== id) }) })
  }
  for (const method of search.methods) {
    active.push({ key: `m:${method}`, label: methodLabel(method), remove: () => patch({ methods: search.methods.filter(m => m !== method) }) })
  }
  for (const vehicle of search.vehicles) {
    active.push({ key: `v:${vehicle}`, label: vehicleLabel(vehicle), remove: () => patch({ vehicles: search.vehicles.filter(v => v !== vehicle) }) })
  }
  if (search.withTip) active.push({ key: 'tip', label: 'Con propina', remove: () => patch({ withTip: false }) })
  if (search.withJobNumber) active.push({ key: 'jobno', label: 'Con # de trabajo', remove: () => patch({ withJobNumber: false }) })
  if (search.min !== null || search.max !== null) {
    let label = `${formatCurrency(search.min ?? 0)} – ${formatCurrency(search.max ?? 0)}`
    if (search.max === null) label = `Desde ${formatCurrency(search.min ?? 0)}`
    else if (search.min === null) label = `Hasta ${formatCurrency(search.max)}`
    active.push({ key: 'amount', label, remove: clearAmounts })
  }

  const exportParams = jobSearchParams(effective)
  const exportUrl = `/api/payment/export${exportParams.toString() ? `?${exportParams}` : ''}`
  // Lo que la compañía ya pagó (sin las propinas cash, como lo por cobrar)
  const paidTotal = totals ? Math.max(0, Math.round((totals.total - totals.tips - totals.pending) * 100) / 100) : 0
  const average = totals && earnedView && totals.count > 0 ? earnedView.earned / totals.count : 0
  // Los totales cuentan solo los cerrados: los en curso se encuentran, pero suman al cerrarlos
  const openFound = totals ? Math.max(0, found - totals.count) : 0

  return (
    <div className="space-y-4">
      {/* Qué buscar */}
      <section className="space-y-3 rounded-xl border border-ink/[0.09] bg-white p-3 shadow-sm sm:p-4">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-3" />
          <input
            type="search"
            value={draft.q}
            onChange={e => { const q = e.target.value; setDraft(prev => ({ ...prev, q })) }}
            placeholder="Pasajero, dirección, compañía, # de trabajo o nota"
            aria-label="Buscar trabajos"
            enterKeyHint="search"
            className="w-full rounded-lg border border-ink/[0.16] bg-white py-2.5 pl-9 pr-9 text-ink placeholder:text-ink-4 focus:border-brand focus:outline-none"
            style={{ fontSize: '16px' }}
          />
          {draft.q && (
            <button type="button" onClick={clearText} aria-label="Borrar texto" className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md p-1 text-ink-3 hover:text-ink">
              <X className="h-4 w-4" />
            </button>
          )}
        </div>

        {/* Cuándo */}
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Fechas">
          {PERIODS.map(p => (
            <Chip key={p.value} active={period === p.value} onClick={() => choosePeriod(p.value)}>{p.label}</Chip>
          ))}
        </div>
        {period === 'custom' && (
          <div className="grid grid-cols-2 gap-2">
            <label className="block text-[12px] font-medium text-ink-2">
              Desde
              <input
                type="date"
                value={search.from}
                max={today}
                onChange={e => patch({ from: e.target.value })}
                className="mt-0.5 w-full rounded-lg border border-ink/[0.16] bg-white px-3 py-2 text-ink focus:border-brand focus:outline-none"
                style={{ fontSize: '16px' }}
              />
            </label>
            <label className="block text-[12px] font-medium text-ink-2">
              Hasta
              <input
                type="date"
                value={search.to}
                max={today}
                onChange={e => patch({ to: e.target.value })}
                className="mt-0.5 w-full rounded-lg border border-ink/[0.16] bg-white px-3 py-2 text-ink focus:border-brand focus:outline-none"
                style={{ fontSize: '16px' }}
              />
            </label>
          </div>
        )}

        {/* Más filtros y orden */}
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setFiltersOpen(v => !v)}
            aria-expanded={filtersOpen}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-[13px] font-semibold transition-colors touch-manipulation ${filtersOpen ? 'border-brand bg-ink/[0.05] text-ink' : 'border-ink/[0.16] text-ink hover:bg-ink/[0.05]'}`}
          >
            <SlidersHorizontal className="h-4 w-4" />
            Filtros
            {filterCount > 0 && <span className="min-w-[18px] rounded-full bg-brand px-1 text-center text-[11px] leading-[18px] text-white">{filterCount}</span>}
            <ChevronDown className={`h-3.5 w-3.5 transition-transform ${filtersOpen ? 'rotate-180' : ''}`} />
          </button>
          <label className="flex items-center gap-1.5 text-[12px] text-ink-2">
            <span className="hidden sm:inline">Ordenar</span>
            <select
              value={search.sort}
              onChange={e => patch({ sort: e.target.value as JobSort })}
              aria-label="Ordenar resultados"
              className="rounded-lg border border-ink/[0.16] bg-white px-2 py-2 text-[13px] font-semibold text-ink focus:border-brand focus:outline-none"
            >
              {JOB_SORTS.map(s => <option key={s.value} value={s.value}>{s.label}</option>)}
            </select>
          </label>
        </div>

        {filtersOpen && (
          <div className="space-y-4 rounded-xl bg-ink/[0.03] p-3 animate-card-in">
            <FilterGroup label="Cobro">
              {([['all', 'Todos'], ['paid', 'Cobrados'], ['pending', 'Por cobrar']] as const).map(([value, label]) => (
                <Chip key={value} active={search.status === value} onClick={() => patch({ status: value })}>{label}</Chip>
              ))}
            </FilterGroup>

            {companyList.length > 0 && (
              <FilterGroup label="Compañía">
                {companyList.map(c => (
                  <Chip key={c.id} active={search.companyIds.includes(c.id)} color={c.color} muted={c.archived} onClick={() => patch({ companyIds: toggle(search.companyIds, c.id) })}>
                    {c.name}{c.archived ? ' (archivada)' : ''}
                  </Chip>
                ))}
                <Chip active={search.companyIds.includes(NO_COMPANY)} onClick={() => patch({ companyIds: toggle(search.companyIds, NO_COMPANY) })}>Sin compañía</Chip>
              </FilterGroup>
            )}

            <FilterGroup label="Cómo te pagaron">
              {PAYMENT_METHODS.map(m => (
                <Chip key={m.value} active={search.methods.includes(m.value)} onClick={() => patch({ methods: toggle<PaymentMethod>(search.methods, m.value) })}>
                  {METHOD_ICONS[m.value]}
                  {m.label}
                </Chip>
              ))}
            </FilterGroup>

            <FilterGroup label="Vehículo">
              {VEHICLES.map(v => (
                <Chip key={v.value} active={search.vehicles.includes(v.value)} onClick={() => patch({ vehicles: toggle(search.vehicles, v.value) })}>{v.label}</Chip>
              ))}
            </FilterGroup>

            <FilterGroup label="Total del trabajo (pago + propina)">
              <div className="grid w-full grid-cols-2 gap-2 sm:max-w-sm">
                <input
                  type="number"
                  inputMode="decimal"
                  min={0}
                  step="0.01"
                  value={draft.min}
                  onChange={e => { const min = e.target.value; setDraft(prev => ({ ...prev, min })) }}
                  placeholder="Mínimo $"
                  aria-label="Total mínimo"
                  className="w-full rounded-lg border border-ink/[0.16] bg-white px-3 py-2 text-ink focus:border-brand focus:outline-none"
                  style={{ fontSize: '16px' }}
                />
                <input
                  type="number"
                  inputMode="decimal"
                  min={0}
                  step="0.01"
                  value={draft.max}
                  onChange={e => { const max = e.target.value; setDraft(prev => ({ ...prev, max })) }}
                  placeholder="Máximo $"
                  aria-label="Total máximo"
                  className="w-full rounded-lg border border-ink/[0.16] bg-white px-3 py-2 text-ink focus:border-brand focus:outline-none"
                  style={{ fontSize: '16px' }}
                />
              </div>
              <div className="flex flex-wrap gap-1.5">
                <Chip active={search.withTip} onClick={() => patch({ withTip: !search.withTip })}>Solo con propina</Chip>
                <Chip active={search.withJobNumber} onClick={() => patch({ withJobNumber: !search.withJobNumber })}>Solo con # de trabajo</Chip>
              </div>
            </FilterGroup>
          </div>
        )}

        {/* Lo que se está filtrando */}
        {active.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 border-t border-ink/[0.08] pt-3">
            {active.map(item => (
              <span key={item.key} className="inline-flex items-center gap-1 rounded-full bg-[#e8f1fb] py-1 pl-2.5 pr-1 text-[12px] font-semibold text-[#1f5a99]">
                {item.label}
                <button type="button" onClick={item.remove} aria-label="Quitar filtro" className="rounded-full p-0.5 hover:bg-[#d3e5f7]">
                  <X className="h-3 w-3" />
                </button>
              </span>
            ))}
            <button type="button" onClick={clearAll} className="ml-1 text-[12px] font-semibold text-ink-2 underline underline-offset-2 hover:text-ink">
              Limpiar todo
            </button>
          </div>
        )}
      </section>

      {/* Lo encontrado */}
      {!pages.loaded ? (
        <div className="space-y-2">
          <div className="h-[132px] animate-pulse rounded-xl border border-ink/[0.09] bg-white" />
          {[0, 1, 2].map(i => <div key={i} className="h-[84px] animate-pulse rounded-xl border border-ink/[0.09] bg-white" />)}
        </div>
      ) : jobs.length === 0 ? (
        <div className="rounded-xl border border-dashed border-ink/[0.18] bg-white px-6 py-10 text-center">
          <SearchX className="mx-auto h-9 w-9 text-ink/[0.25]" />
          <p className="mt-3 text-[15px] font-semibold text-ink">No encontramos trabajos{active.length > 0 ? ' con estos filtros' : ''}</p>
          <p className="mt-1 text-[13px] text-ink-2">
            {active.length > 0 ? 'Prueba con otras fechas o quita algún filtro.' : 'Cuando guardes trabajos, aquí podrás buscarlos.'}
          </p>
          {active.length > 0 && (
            <button type="button" onClick={clearAll} className="mt-4 rounded-xl bg-brand px-4 py-2.5 text-[14px] font-semibold text-white hover:bg-brand-dark">
              Limpiar filtros
            </button>
          )}
        </div>
      ) : (
        <>
          {/* El cliente buscado por su nombre: sus viajes y propinas, y su historial */}
          {clients.length > 0 && (
            <div className="space-y-2" data-search-clients="">
              {clients.map(client => <ClientCard key={client.key} client={client} />)}
            </div>
          )}

          {totals && (
            <section className="rounded-xl border border-ink/[0.09] bg-white p-4 shadow-sm">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 text-[12px] font-semibold uppercase tracking-wide text-ink-2">
                    {plural(found, 'trabajo encontrado', 'trabajos encontrados')}
                    {loading && <Loader2 className="h-3.5 w-3.5 animate-spin text-ink-3" />}
                  </div>
                  <div className="mt-1 text-[30px] font-bold leading-none tabular-nums text-emerald-600">{formatCurrency(earnedView?.earned ?? totals.earned)}</div>
                  <div className="mt-1.5 text-[12px] tabular-nums text-ink-2">
                    {formatHM(totals.seconds)} · {formatCurrency(earnedView?.rate ?? totals.rate)}/h · {formatCurrency(average)} por trabajo
                  </div>
                </div>
                <a
                  href={exportUrl}
                  download
                  className="inline-flex flex-shrink-0 items-center gap-1.5 rounded-lg border border-ink/[0.16] px-3 py-2 text-[13px] font-semibold text-ink hover:bg-ink/[0.05] touch-manipulation"
                >
                  <Download className="h-4 w-4" />
                  <span className="hidden sm:inline">Exportar</span> CSV
                </a>
              </div>
              <div className="mt-3 grid grid-cols-3 gap-2">
                <div className="rounded-lg bg-emerald-50 px-2.5 py-2">
                  <div className="text-[10px] font-semibold uppercase tracking-wide text-emerald-700">Cobrado</div>
                  <div className="text-[14px] font-bold tabular-nums text-emerald-800">{formatCurrency(paidTotal)}</div>
                </div>
                <div className="rounded-lg bg-amber-50 px-2.5 py-2">
                  <div className="text-[10px] font-semibold uppercase tracking-wide text-amber-700">Por cobrar</div>
                  <div className="text-[14px] font-bold tabular-nums text-amber-800">{formatCurrency(totals.pending)}</div>
                </div>
                <div className="rounded-lg bg-ink/[0.05] px-2.5 py-2">
                  <div className="text-[10px] font-semibold uppercase tracking-wide text-ink-2">Propinas</div>
                  <div className="text-[14px] font-bold tabular-nums text-ink">{formatCurrency(totals.tips)}</div>
                </div>
              </div>
              {openFound > 0 && (
                <p className="mt-2.5 flex items-start gap-1.5 rounded-lg bg-amber-50 px-2.5 py-2 text-[12px] text-amber-900">
                  <Lock className="mt-0.5 h-3.5 w-3.5 flex-shrink-0 text-amber-700" />
                  {openFound === 1
                    ? '1 sigue en curso: no suma aquí ni en Cobros hasta que lo cierres. Ábrelo y toca «Cerrar trabajo».'
                    : `${openFound} siguen en curso: no suman aquí ni en Cobros hasta que los cierres. Ábrelos y toca «Cerrar trabajo».`}
                </p>
              )}
            </section>
          )}

          {onMove && jobs.some(j => j.jobNumber) && (
            <button
              type="button"
              onClick={startMove}
              disabled={moving === 'loading'}
              className="flex w-full items-center gap-3 rounded-xl border border-dashed border-ink/[0.2] bg-white px-4 py-3 text-left hover:bg-ink/[0.03] disabled:opacity-60 touch-manipulation"
            >
              <span className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-lg bg-ink/[0.06] text-ink">
                {moving === 'loading' ? <Loader2 className="h-4 w-4 animate-spin" /> : <ArrowRightLeft className="h-4 w-4" />}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[14px] font-semibold text-ink">
                  {moveCount === 1 ? 'Pasar este trabajo a Por Hora' : `Pasar estos ${moveCount} trabajos a Por Hora`}
                </span>
                <span className={`block text-[12px] ${moving === 'failed' ? 'text-[#e03e3e]' : 'text-ink-2'}`}>
                  {moving === 'failed' ? 'No se pudieron cargar todos. Intenta de nuevo.' : '¿Son de una compañía por hora? Muévelos todos juntos.'}
                </span>
              </span>
              <ChevronRight className="h-4 w-4 flex-shrink-0 text-ink-3" />
            </button>
          )}

          <div className="flex items-center justify-between gap-2 px-1">
            <span className="text-[12px] text-ink-2">
              {jobs.length < found ? `Mostrando ${jobs.length} de ${found}` : `${found} de ${found}`}
              {' · '}{JOB_SORTS.find(s => s.value === search.sort)?.label.toLowerCase()}
            </span>
            <button
              type="button"
              onClick={() => setExpandAll(v => !v)}
              className="text-[12px] font-semibold text-brand hover:underline"
            >
              {expandAll ? 'Ocultar detalles' : 'Ver todos los detalles'}
            </button>
          </div>

          <div className={`space-y-2 transition-opacity ${loading ? 'opacity-60' : ''}`}>
            {jobs.map(job => (
              <ResultCard
                key={job.id}
                job={job}
                query={search.q}
                open={expandAll}
                averageRate={averageRate}
                onOpen={onOpen}
              />
            ))}
          </div>

          <LoadMore
            hasMore={pages.hasMore}
            loading={pages.loadingMore}
            failed={pages.moreFailed}
            count={jobs.length}
            onLoadMore={pages.loadMore}
            label={`Ver más · quedan ${Math.max(0, found - jobs.length)}`}
          />
          {pages.truncated && (
            <p className="text-center text-[12px] text-ink-3">
              Hay más resultados de los que caben en la lista. Acota con fechas o filtros, o descárgalos todos en el CSV.
            </p>
          )}
        </>
      )}
    </div>
  )
}
