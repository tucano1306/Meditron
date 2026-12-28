'use client'

import { useEffect, useRef, useState } from 'react'
import { Briefcase, Clock, Gauge, Plus, Search, SlidersHorizontal, TrendingUp, X } from 'lucide-react'
import { formatCurrency, getFloridaDateString } from '@/lib/utils'
import { formatHM, shownColor, withAlpha } from '@/lib/display'
import { formatKeyLong, formatTime12 } from '@/lib/report-format'
import { isCoveredByDayPay, isEndPending, isRunningNow, jobTitle, methodLabel, newestJobFirst, ratePerHour, summarizeJobs, vehicleLabel, viewEarned, viewTotals, type PaymentJob } from '@/lib/payment-jobs'
import { useTipsView } from '@/hooks/useTipsView'
import { useJobPages } from '@/hooks/useJobPages'
import { useNow } from '@/hooks/useNow'
import { LoadMore } from '@/components/ui/LoadMore'
import { RepeatBadge } from '@/components/ui/RepeatBadge'
import { METHOD_ICONS, PendingPill, RateBadge, relativeDayLabel } from './shared'
import { TripBadge } from '../TripSection'
import { JobStatusPill } from './JobStatus'
import { LiveJobCard } from './LiveJobCard'
import { HeroChip, HeroFigure, PreviousWeekButton, useShownWeek, WeekHero, WeekNav } from './WeekNav'
import { countLabel } from '@/lib/pay-companies'

type StatusFilter = 'all' | 'paid' | 'pending'

/** Trabajos por página en la lista de la semana (o de la búsqueda) */
const PAGE_SIZE = 30

interface JobCardProps {
  readonly job: PaymentJob
  readonly averageRate?: number
  readonly onOpen: (job: PaymentJob) => void
  /**
   * En la lista de Trabajos: sin cerrar, se despega de las demás; y el que
   * corre ahora mismo (sin terminar, de las últimas 24 h) se ve en grande,
   * con su estado y el tiempo corriendo (LiveJobCard)
   */
  readonly standOut?: boolean
  /** La hora del teléfono (ms), para saber si el trabajo sigue corriendo */
  readonly now?: number
}

/** Tarjeta de un trabajo: blanca y plana, con un filo apenas marcado (estilo «Fintech moderna») */
const CARD = 'group flex min-h-[92px] w-full items-stretch gap-3 rounded-2xl border border-ink/[0.07] bg-white px-3.5 py-3.5 text-left shadow-sm transition-[transform,border-color] duration-150 hover:border-ink/[0.16] touch-manipulation active:scale-[0.99]'
/** La del trabajo sin cerrar: el mismo blanco con el borde índigo, para que se vea que falta cerrarlo */
const LIVE_CARD = 'group relative flex min-h-[100px] w-full items-stretch gap-3 rounded-2xl border-[1.5px] border-brand/60 bg-white px-3.5 py-4 text-left shadow-sm transition-transform duration-150 touch-manipulation active:scale-[0.99]'

export function JobCard({ job, averageRate, onOpen, standOut = false, now }: JobCardProps) {
  // Con o sin la propina cash, como diga el interruptor (el mismo de cada trabajo)
  const withTips = useTipsView() === 'with'
  const earned = viewEarned(job, withTips)
  const covered = isCoveredByDayPay(job)
  const title = jobTitle(job)
  // Sin cerrar = en curso; al cerrarlo vuelve a verse como las demás. El que
  // corre ahora mismo, en grande
  const live = standOut && job.closedAt === null
  if (live && now !== undefined && isRunningNow(job, now)) return <LiveJobCard job={job} earned={earned} covered={covered} onOpen={onOpen} />
  return (
    <button
      type="button"
      onClick={() => onOpen(job)}
      data-job-id={job.id}
      data-guide={job.closedAt === null ? 'job-open' : undefined}
      className={live ? LIVE_CARD : CARD}
    >
      <div className={`flex w-[68px] flex-shrink-0 flex-col justify-center border-r pr-2 text-[12px] leading-snug tabular-nums text-ink-2 ${live ? 'border-brand/20' : 'border-ink/[0.08]'}`}>
        <span className="text-[13px] font-semibold text-ink">{formatTime12(job.startTime)}</span>
        {isEndPending(job) ? (
          <span className={live ? 'font-semibold text-emerald-700' : undefined}>en curso</span>
        ) : (
          <>
            <span>{formatTime12(job.endTime)}</span>
            <span className="mt-1 text-[11px]">{formatHM(job.duration)}</span>
          </>
        )}
      </div>
      <div className="min-w-0 flex-1 self-center">
        <div className="flex items-start gap-1.5">
          {job.company && <span className="mt-[5px] h-3 w-3 flex-shrink-0 rounded-full" style={{ backgroundColor: shownColor(job.company.color) }} aria-hidden />}
          {/* Las estrellas (y la propina) al lado del nombre y, si no caben, debajo; tocarlas abre su historial */}
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-1.5 gap-y-0.5">
            <span className="line-clamp-2 min-w-0 break-words text-[16px] font-semibold leading-snug text-ink">{title}</span>
            <RepeatBadge target={{ kind: 'job', id: job.id }} trips={job.clientTrips} tip={job.tip} tipLabel="Propina de este viaje" />
          </div>
        </div>
        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
          <JobStatusPill closed={job.closedAt !== null} small />
          {job.paymentStatus === 'pending' && <PendingPill small />}
          {job.company && job.company.name !== title && (
            <span className="rounded-md px-2 py-0.5 text-[11px] font-semibold" style={{ backgroundColor: withAlpha(job.company.color, 0.1), color: shownColor(job.company.color) }}>{job.company.name}</span>
          )}
          {job.jobNumber && title !== `Trabajo #${job.jobNumber}` && (
            <span className="rounded-md bg-brand px-2 py-0.5 font-mono text-[11px] font-semibold text-white">#{job.jobNumber}</span>
          )}
          {job.vehicle && <span className="rounded-md bg-ink/[0.06] px-2 py-0.5 text-[11px] text-ink-2">{vehicleLabel(job.vehicle)}</span>}
          {job.paymentMethod && (
            <span className="inline-flex items-center gap-1 rounded-md bg-ink/[0.06] px-2 py-0.5 text-[11px] text-ink-2">
              {METHOD_ICONS[job.paymentMethod]}
              {methodLabel(job.paymentMethod)}
            </span>
          )}
          <TripBadge trip={job} className="rounded-md bg-ink/[0.06] px-2 py-0.5 text-[11px] text-ink" />
          {job.notes && <span className="truncate text-[12px] text-ink-3">{job.notes}</span>}
        </div>
      </div>
      <div className="flex flex-shrink-0 flex-col items-end justify-center gap-1">
        <span className={`text-[19px] font-bold tabular-nums ${earned > 0 ? 'text-emerald-600' : 'text-ink-3'}`}>{formatCurrency(earned)}</span>
        {job.tip > 0 && <span className="text-[11px] text-ink-2 tabular-nums">{withTips ? `incl. ${formatCurrency(job.tip)} propina` : `+ ${formatCurrency(job.tip)} propina aparte`}</span>}
        {earned === 0 ? (
          <span className="rounded-md bg-ink/[0.06] px-2 py-0.5 text-[11px] font-semibold text-ink-2">{covered ? 'Día ya pagado' : 'Sin pago'}</span>
        ) : !isEndPending(job) && (
          <RateBadge rate={ratePerHour(earned, job.duration)} average={averageRate} />
        )}
      </div>
    </button>
  )
}

interface PaymentJobsPanelProps {
  /** Compañía que se ve (NO_COMPANY = sin compañía); null = todas */
  readonly scope: string | null
  readonly refreshKey: number
  readonly averageRate?: number
  readonly onOpen: (job: PaymentJob) => void
  readonly onAdd: () => void
  /** Abre la pestaña Buscar (con todos los filtros) con este texto */
  readonly onAdvancedSearch?: (query: string) => void
  /**
   * Un trabajo que se acaba de comenzar: la lista vuelve a la semana que corre
   * (sin búsqueda ni filtro) y, cuando llega, lo centra en la pantalla.
   * `nonce` cambia con cada trabajo que se comienza
   */
  readonly focus?: { readonly id: string; readonly nonce: number } | null
  /** Ya se centró: la página deja de pedirlo */
  readonly onFocused?: () => void
  /** La compañía anota un total por día (como Lyft): se cuentan días, no trabajos */
  readonly perDay?: boolean
}

/** Lo que tarda en bajar suave hasta la tarjeta */
const SCROLL_MS = 650

/** La tarjeta en el medio de la pantalla, con un pequeño salto al llegar */
function centerOnScreen(el: HTMLElement, still: boolean) {
  el.scrollIntoView({ behavior: still ? 'auto' : 'smooth', block: 'center' })
  if (still) return
  el.animate(
    [
      { transform: 'scale(0.94)', opacity: 0.55 },
      { transform: 'scale(1.03)', opacity: 1, offset: 0.6 },
      { transform: 'scale(1)', opacity: 1 },
    ],
    { duration: 700, delay: SCROLL_MS / 2, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', fill: 'backwards' },
  )
}

export function PaymentJobsPanel({ scope, refreshKey, averageRate, onOpen, onAdd, onAdvancedSearch, focus = null, onFocused, perDay = false }: PaymentJobsPanelProps) {
  const today = getFloridaDateString()
  // Solo la semana que corre (lunes a domingo); las otras, con las flechas
  const { week, isThisWeek, show } = useShownWeek(today)
  const [query, setQuery] = useState('')
  const [status, setStatus] = useState<StatusFilter>('all')
  const headerRef = useRef<HTMLDivElement>(null)
  const listRef = useRef<HTMLDivElement>(null)

  // Llegó otro trabajo para centrar: la semana que corre, sin búsqueda ni filtro
  // (si la lista ya estaba abierta en otra semana o buscando otra cosa)
  const [focusSeen, setFocusSeen] = useState(focus?.nonce ?? null)
  if (focus && focus.nonce !== focusSeen) {
    setFocusSeen(focus.nonce)
    setQuery('')
    setStatus('all')
    show(today)
  }

  const searching = query.trim().length >= 2
  const params = new URLSearchParams(searching ? { q: query.trim() } : { from: week.start, to: week.end })
  if (status !== 'all') params.set('status', status)
  if (scope) params.set('companyId', scope)
  params.set('r', String(refreshKey))
  // Por páginas: primero lo más reciente (hoy) y el resto al bajar
  const pages = useJobPages(`/api/payment/jobs?${params}`, PAGE_SIZE)
  const { jobs, loading } = pages

  // Cuando la lista ya trae el trabajo que se comenzó: al centro de la pantalla
  const centered = useRef<number | null>(null)
  const recenter = useRef<ReturnType<typeof setTimeout> | null>(null)
  const target = focus && !loading && jobs.some(job => job.id === focus.id) ? focus : null
  useEffect(() => {
    if (!target || centered.current === target.nonce) return
    const el = listRef.current?.querySelector<HTMLElement>(`[data-job-id="${CSS.escape(target.id)}"]`)
    if (!el) return
    centered.current = target.nonce
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    centerOnScreen(el, still)
    // Si algo de arriba cambió de alto mientras bajaba, otra vez al centro
    if (recenter.current !== null) clearTimeout(recenter.current)
    recenter.current = setTimeout(() => {
      recenter.current = null
      if (!el.isConnected) return
      const box = el.getBoundingClientRect()
      const off = box.top + box.height / 2 - window.innerHeight / 2
      if (Math.abs(off) > 48) el.scrollIntoView({ behavior: still ? 'auto' : 'smooth', block: 'center' })
    }, SCROLL_MS + 150)
    onFocused?.()
  }, [target, onFocused])
  useEffect(() => () => { if (recenter.current !== null) clearTimeout(recenter.current) }, [])

  const withTips = useTipsView() === 'with'
  // Para saber cuál trabajo corre ahora mismo (ese se ve en grande)
  const now = useNow(60_000)
  // Los totales son de la semana (o la búsqueda) entera, aunque falten páginas
  const totals = pages.totals ?? summarizeJobs(jobs)
  const shown = viewTotals(totals, withTips)
  // Del más nuevo al más viejo, también al juntar las páginas que se van cargando
  const byDay = new Map<string, PaymentJob[]>()
  for (const job of [...jobs].sort(newestJobFirst)) byDay.set(job.date, [...(byDay.get(job.date) ?? []), job])
  const days = [...byDay.entries()].sort((a, b) => b[0].localeCompare(a[0]))
  const filterWord = status === 'paid' ? 'cobrados ' : status === 'pending' ? 'por cobrar ' : ''

  /** La semana anterior desde el final de la lista: se ve desde sus fechas */
  const showPrevious = (day: string) => {
    show(day)
    headerRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  const countChip = <HeroChip icon={Briefcase}>{countLabel(totals.count, perDay)}</HeroChip>

  return (
    <div className="space-y-4">
      <div ref={headerRef} className="scroll-mt-20 space-y-3">
        {/* La semana en grande (o lo que se busca): lo ganado y lo demás en pastillas */}
        {searching ? (
          <WeekHero>
            <div className="px-2 pt-1 text-center">
              <div className="truncate text-[18px] font-extrabold leading-tight tracking-tight">Resultados para “{query.trim()}”</div>
              <div className="mt-0.5 text-[13px] font-semibold text-white/85">En todas las fechas</div>
            </div>
            <HeroFigure amount={shown.earned}>
              <HeroChip tone="emerald" icon={TrendingUp}>ganado</HeroChip>
              {countChip}
            </HeroFigure>
          </WeekHero>
        ) : (
          <WeekNav start={week.start} today={today} loading={loading} onChange={show}>
            <HeroFigure key={week.start} amount={shown.earned}>
              <HeroChip tone="emerald" icon={TrendingUp}>ganado</HeroChip>
              {countChip}
              <HeroChip icon={Clock}>{formatHM(totals.seconds)}</HeroChip>
              {totals.count > 0 && <HeroChip icon={Gauge}>{formatCurrency(shown.rate)}/h</HeroChip>}
            </HeroFigure>
          </WeekNav>
        )}

        <section className="rounded-xl border border-ink/[0.09] bg-white p-3 shadow-sm sm:p-4">
          {/* Buscar y filtrar */}
          <div className="flex flex-col gap-2 sm:flex-row">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-3" />
              <input
                type="search"
                value={query}
                onChange={e => setQuery(e.target.value)}
                placeholder={scope ? 'Buscar cliente, número o nota' : 'Buscar compañía, cliente o nota'}
                className="w-full rounded-lg border border-ink/[0.16] bg-white py-2 pl-9 pr-9 text-ink placeholder:text-ink-4 focus:border-brand focus:outline-none"
                style={{ fontSize: '16px' }}
              />
              {query && (
                <button type="button" onClick={() => setQuery('')} aria-label="Limpiar búsqueda" className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md p-1 text-ink-3 hover:text-ink">
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>
            {onAdvancedSearch && (
              <button
                type="button"
                onClick={() => onAdvancedSearch(query.trim())}
                className="inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border border-ink/[0.16] px-3 py-1.5 text-[12px] font-semibold text-ink hover:bg-ink/[0.05] touch-manipulation"
              >
                <SlidersHorizontal className="h-3.5 w-3.5" /> Más filtros
              </button>
            )}
            <div className="grid grid-cols-3 gap-1 rounded-lg bg-ink/[0.06] p-1 sm:w-auto" role="tablist" aria-label="Filtrar por cobro">
              {([['all', 'Todos'], ['paid', 'Cobrados'], ['pending', 'Por cobrar']] as const).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  role="tab"
                  aria-selected={status === value}
                  onClick={() => setStatus(value)}
                  className={`whitespace-nowrap rounded-md px-2.5 py-1.5 text-[12px] font-semibold transition-all touch-manipulation ${status === value ? 'bg-white text-ink shadow-sm' : 'text-ink-2 hover:text-ink'}`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        </section>
      </div>

      {/* Lista por día */}
      {days.length === 0 && !loading ? (
        <div className="rounded-xl border border-dashed border-ink/[0.18] bg-white px-6 py-10 text-center">
          <Briefcase className="mx-auto h-9 w-9 text-ink/[0.25]" />
          <p className="mt-3 text-[15px] font-semibold text-ink">
            {searching ? 'No encontramos trabajos con esa búsqueda' : perDay && !filterWord ? `No hay días anotados ${isThisWeek ? 'esta semana' : 'en esa semana'}` : `No hay trabajos ${filterWord}${isThisWeek ? 'esta semana' : 'en esa semana'}`}
          </p>
          <p className="mt-1 text-[13px] text-ink-2">{perDay ? 'Al terminar el día, anota lo que hiciste.' : 'Usa el cronómetro o agrega un trabajo que ya hiciste.'}</p>
          <button type="button" onClick={onAdd} className="mt-4 inline-flex items-center gap-2 rounded-xl bg-brand px-4 py-2.5 text-[14px] font-semibold text-white hover:bg-brand-dark">
            <Plus className="h-4 w-4" /> {perDay ? 'Anotar el total de un día' : 'Agregar trabajo'}
          </button>
          {!searching && <div className="mt-3"><PreviousWeekButton start={week.start} onShow={showPrevious} /></div>}
        </div>
      ) : (
        <div ref={listRef} className={`space-y-4 transition-opacity ${loading ? 'opacity-60' : ''}`}>
          {days.map(([date, list]) => {
            const dayTotals = pages.days[date] ?? summarizeJobs(list)
            return (
              <section key={date} className="space-y-2">
                <div className="flex items-baseline justify-between gap-2 px-1">
                  <span className="text-[13px] font-bold text-ink">{relativeDayLabel(date, today, formatKeyLong(date))}</span>
                  <span className="text-[12px] text-ink-2 tabular-nums">
                    {formatCurrency(viewTotals(dayTotals, withTips).earned)} · {dayTotals.count} · {formatHM(dayTotals.seconds)}
                  </span>
                </div>
                {list.map(job => (
                  <JobCard key={job.id} job={job} averageRate={averageRate} onOpen={onOpen} standOut now={now} />
                ))}
              </section>
            )
          })}
          <LoadMore
            hasMore={pages.hasMore}
            loading={pages.loadingMore}
            failed={pages.moreFailed}
            count={jobs.length}
            onLoadMore={pages.loadMore}
            label={searching ? 'Ver más resultados' : 'Ver más trabajos de la semana'}
          />
          {/* Lo de antes, solo si se pide: semana por semana */}
          {!searching && !pages.hasMore && !loading && <PreviousWeekButton start={week.start} onShow={showPrevious} />}
        </div>
      )}
    </div>
  )
}
