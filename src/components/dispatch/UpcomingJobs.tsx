'use client'

import { useEffect, useRef, useState } from 'react'
import dynamic from 'next/dynamic'
import { AlarmClock, AlertTriangle, Bus, Car, ChevronDown, ChevronRight, Loader2, Mail, Play, Undo2, X } from 'lucide-react'
import type { StartedJob, UpcomingJobView } from '@/lib/dispatch-store'
import { useNow } from '@/hooks/useNow'
import { formatCurrency } from '@/lib/utils'
import type { JobFocus } from '@/lib/job-focus'
import { ASK_BEFORE_MS, autoStartLine, dayLabel, shortName, time12, untilLabel } from './format'
import { RepeatBadge } from '@/components/ui/RepeatBadge'
import { PassengerRatingLine } from '@/components/PassengerRating'
import { tipTimesLabel } from '@/lib/client-history'
import { JobAlertsPrompt } from './JobAlerts'
import { AUTO_START_LATE_MS, autoStartOf } from '@/lib/auto-start'
import { stopPlaces as placesOf } from '@/lib/route-stops'
import { PROVIDER_LABEL, type MailProvider } from '@/lib/mail-connect-shared'

/** Las paradas extra que caben en la tarjeta; las demás se cuentan (+N más) */
const CARD_STOPS = 2

// Los trabajos que llegaron por correo (LPC y Dignitary) y no han empezado, de
// la compañía elegida y de nadie más. «Comenzar» crea el trabajo en la app con
// la hora de ahora. Con «Comenzar solos a su hora» (viene encendido; el chofer
// lo apaga aquí), cada uno empieza solo a la hora de la recogida
// (src/lib/dispatch-autostart.ts): con la app a la vista, en ese momento se le
// pide al servidor y se muestra en curso; con la app cerrada lo hace la
// revisión de cada 5 minutos y llega un aviso. Si uno ya no va a empezar solo,
// la tarjeta dice por qué. Mientras
// la pantalla está abierta se lee el buzón cada pocos minutos, así los nuevos
// aparecen solos; y si llega el aviso de uno al teléfono (JobAlerts), la lista
// se pide otra vez. «Ver trabajo» en el pantallazo de un aviso abre ese trabajo
// (con su tarjeta en el medio de la pantalla, debajo de la hoja).

const UpcomingJobSheet = dynamic(() => import('./UpcomingJobSheet').then(m => m.UpcomingJobSheet), { ssr: false })
const DispatchSetupSheet = dynamic(() => import('./DispatchSetupSheet').then(m => m.DispatchSetupSheet), { ssr: false })

type Mode = 'payment' | 'hourly'

interface UpcomingData {
  enabled: boolean
  suggested: boolean
  /** «Comenzar solos a su hora»: desde cuándo está encendido (null: apagado) */
  autoStartSince: string | null
  /** Por Hora: hay un turno en curso (el próximo no empieza solo hasta terminarlo) */
  shiftRunning?: boolean
  /** Los correos conectados que Meditron ya no puede leer */
  mailDown?: MailProvider[]
  jobs: UpcomingJobView[]
  unassigned: UpcomingJobView[]
}

/** Lo que responde /api/dispatch/sync de los que empezaron solos (o no pudieron) */
interface SyncData {
  started?: { upcomingId: string; jobNumber: string; started: StartedJob }[]
  failed?: { upcomingId: string; error: string }[]
}

/** Lo que dice una tarjeta de «Comenzar solos a su hora» */
type AutoNote =
  | { kind: 'later'; text: string }
  | { kind: 'due'; late: boolean }
  | { kind: 'blocked' }
  /** Ya no empieza solo: su hora pasó antes de encenderlo o hace más de 3 horas */
  | { kind: 'missed'; tooLate: boolean }

interface UpcomingJobsProps {
  readonly mode: Mode
  readonly companyId: string | null
  readonly companyName: string | null
  /** Cambia cuando la página vuelve a cargar lo suyo */
  readonly refreshKey?: number
  /** Empezó un próximo: al tocar Comenzar o solo, a su hora (`auto`) */
  readonly onStarted: (started: StartedJob, job: Pick<UpcomingJobView, 'jobNumber'>, auto: boolean) => void
  /** «Ver trabajo» en el pantallazo de un aviso: ese trabajo se abre (src/lib/job-focus.ts) */
  readonly focus?: JobFocus | null
}

const SYNC_EVERY_MS = 3 * 60 * 1000
/** Con la app a la vista: cada cuánto se mira si a uno ya le llegó su hora para pedirle al servidor que lo comience */
const AUTO_CHECK_EVERY_MS = 15_000
/**
 * Pasada su hora, cuánto se sigue pidiendo así y la tarjeta dice «Empezando
 * solo…»; si después de esto sigue aquí (sin conexión, o no pudo), dice que no
 * empezó y que se toque Comenzar
 */
const AUTO_DUE_MS = 10 * 60 * 1000
/** Los más cercanos que se ven sin abrir la lista (lo demás de la pantalla no queda tan abajo) */
const SHOWN_FIRST = 2
/** Entre el primer toque de "Es de …" y el que lo confirma */
const CONFIRM_GUARD_MS = 600
/** Lo que se ilumina la tarjeta del trabajo del aviso al cerrar su hoja */
const GLOW_MS = 3600
const HINT_KEY = 'meditron_dispatch_hint_hidden'

function hintHiddenSaved(): boolean {
  if (typeof window === 'undefined') return false
  try {
    return localStorage.getItem(HINT_KEY) === '1'
  } catch {
    return false
  }
}

async function postAction(id: string, body: Record<string, unknown>): Promise<{ success: boolean; data?: unknown; error?: string }> {
  const res = await fetch(`/api/dispatch/jobs/${encodeURIComponent(id)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  return res.json()
}

function Badge({ tone, children }: { readonly tone: 'rose' | 'amber' | 'slate' | 'emerald'; readonly children: string }) {
  const tones = {
    rose: 'bg-rose-100 text-rose-700',
    amber: 'bg-amber-100 text-amber-800',
    slate: 'bg-ink/[0.07] text-ink-2',
    emerald: 'bg-emerald-100 text-emerald-800',
  }
  return <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${tones[tone]}`}>{children}</span>
}

/**
 * Meditron ya no puede leer el correo conectado (Microsoft o Google le quitó el
 * permiso): los trabajos nuevos no van a llegar hasta conectarlo otra vez
 */
function MailDown({ providers }: { readonly providers: readonly MailProvider[] }) {
  return providers.map(provider => (
    <div key={provider} role="alert" data-mail-down={provider} className="rounded-2xl border border-amber-300 bg-amber-50 p-3 text-amber-900">
      <p className="flex items-start gap-2 text-[13px] font-bold">
        <AlertTriangle className="mt-0.5 h-4 w-4 flex-shrink-0" />
        <span className="min-w-0">{`Meditron ya no puede leer tu ${PROVIDER_LABEL[provider]}`}</span>
      </p>
      <p className="mt-0.5 pl-6 text-[12px]">Vuelve a dar permiso para que tus trabajos sigan entrando solos.</p>
      <a
        href={`/api/${provider}/connect`}
        className="mt-2.5 flex w-full items-center justify-center gap-2 rounded-xl bg-amber-500 px-3 py-2.5 text-[14px] font-bold text-white touch-manipulation"
      >
        <Mail className="h-4 w-4" /> Volver a conectar
      </a>
    </div>
  ))
}

interface CardProps {
  readonly job: UpcomingJobView
  /** Es la del aviso que se abrió: se ilumina un momento */
  readonly glow: boolean
  readonly now: number
  readonly busy: boolean
  readonly asking: boolean
  readonly error: string | null
  /** «Comenzar solos a su hora» (null: apagado o no empieza solo) */
  readonly auto: AutoNote | null
  readonly onOpen: () => void
  readonly onStart: () => void
  readonly onCancelAsk: () => void
  readonly onDismiss: () => void
}

function UpcomingCard({ job, glow, now, busy, asking, error, auto, onOpen, onStart, onCancelAsk, onDismiss }: CardProps) {
  const cancelled = job.cancelledAt !== null
  const tone = cancelled ? 'card-tone-rose' : job.modifiedAt ? 'card-tone-amber' : 'card-tone-sky'
  const VehicleIcon = job.vehicleClass === 'bus' ? Bus : Car
  const day = dayLabel(job.date, now)
  const until = untilLabel(job.pickupAt, now)
  const people = [job.pax ? `${job.pax} pax` : null, shortName(job.passenger)].filter(Boolean).join(' · ')
  const vehicle = [job.vehicle, job.unit].filter(Boolean).join(' · ')
  const stopPlaces = placesOf(job.stops)
  return (
    <article data-upcoming-id={job.id} className={`card-depth ${tone} rounded-2xl p-3.5 ${glow ? 'upcoming-glow' : ''}`}>
      <button type="button" onClick={onOpen} className="block w-full text-left touch-manipulation" aria-label={`Ver el trabajo #${job.jobNumber}`}>
        <div className="flex items-start gap-3">
          <div className="flex min-w-[76px] flex-shrink-0 flex-col items-center rounded-xl bg-ink/[0.04] px-2 py-1.5">
            <span className="text-[10px] font-bold uppercase tracking-wide text-sky-700">{day ?? 'Sin fecha'}</span>
            <span className="text-[16px] font-extrabold leading-tight text-ink">{time12(job.time) ?? '—'}</span>
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="font-mono text-[12px] font-bold text-ink-2">#{job.jobNumber}</span>
              <RepeatBadge target={{ kind: 'upcoming', id: job.id }} trips={job.clientTrips} tip={job.clientTipTotal} tipLabel={tipTimesLabel(job.clientTips)} />
              {until && !cancelled && <span className="rounded-full bg-sky-100 px-2 py-0.5 text-[11px] font-semibold text-sky-800">{until}</span>}
              {cancelled && <Badge tone="rose">Cancelado</Badge>}
              {!cancelled && job.modifiedAt && <Badge tone="amber">Cambió</Badge>}
              {job.collect === false && <Badge tone="slate">No cobrar</Badge>}
              {job.collect === true && <Badge tone="emerald">Cobrar</Badge>}
            </div>
            <p className={`mt-0.5 truncate text-[14px] font-bold ${cancelled ? 'text-ink-3 line-through' : 'text-ink'}`}>{job.serviceType ?? job.sourceName}</p>
            {(vehicle || people) && (
              <p className="flex items-center gap-1 truncate text-[12px] text-ink-2">
                <VehicleIcon className="h-3.5 w-3.5 flex-shrink-0" />
                <span className="truncate">{[vehicle, people].filter(Boolean).join(' · ')}</span>
              </p>
            )}
          </div>
          <ChevronRight className="mt-1 h-4 w-4 flex-shrink-0 text-ink-4" />
        </div>
        {/* Lo que le dieron al pasajero los choferes de Larry's, con su nombre */}
        <PassengerRatingLine view={job.passengerRating} className="mt-2.5 rounded-xl bg-white/70 px-3 py-2" />
        {(job.pickup || job.dropoff || stopPlaces.length > 0) && (
          <div className="mt-2.5 space-y-1 rounded-xl bg-white/70 px-3 py-2 text-[12px] text-ink">
            {job.pickup && (
              <p className="flex items-start gap-2"><span className="mt-[5px] h-2 w-2 flex-shrink-0 rounded-full bg-emerald-500" /><span className="line-clamp-1">{job.pickup}</span></p>
            )}
            {/* Las paradas extra (ST) de la hoja del viaje, en orden; las esperas se ven al abrirlo */}
            {stopPlaces.slice(0, CARD_STOPS).map((place, i) => (
              <p key={`${i}:${place}`} className="flex items-start gap-2" data-upcoming-stop>
                <span className="mt-[5px] h-2 w-2 flex-shrink-0 rounded-full bg-amber-500" />
                <span className="line-clamp-1"><span className="mr-1 text-[11px] font-bold text-amber-700">{stopPlaces.length === 1 ? 'Parada extra' : `Parada ${i + 1}`}</span>{place}</span>
              </p>
            ))}
            {stopPlaces.length > CARD_STOPS && <p className="pl-4 text-[11px] font-semibold text-amber-700">+{stopPlaces.length - CARD_STOPS} más</p>}
            {job.dropoff && (
              <p className="flex items-start gap-2"><span className="mt-[5px] h-2 w-2 flex-shrink-0 rounded-full bg-rose-500" /><span className="line-clamp-1">{job.dropoff}</span></p>
            )}
          </div>
        )}
      </button>

      <div className="mt-3 flex items-center gap-2">
        <div className="min-w-0 flex-1 leading-tight">
          {job.estimate ? (
            <>
              <p className="text-[15px] font-extrabold text-emerald-700">
                {job.estimate.per === 'hour' ? `${formatCurrency(job.estimate.amount)}/h` : `Te toca ${formatCurrency(job.estimate.amount)}`}
              </p>
              {job.baseRate && job.estimate.per === 'job' ? <p className="text-[11px] text-ink-3">Flat Rate {formatCurrency(job.baseRate)}</p> : null}
            </>
          ) : job.baseRate ? (
            <p className="text-[13px] font-semibold text-ink-2">Flat Rate {formatCurrency(job.baseRate)}</p>
          ) : (
            <p className="text-[12px] text-ink-3">{job.sourceName}</p>
          )}
        </div>
        {cancelled ? (
          <button
            type="button"
            onClick={onDismiss}
            disabled={busy}
            className="flex items-center gap-1.5 rounded-xl border border-rose-200 bg-white px-3.5 py-2.5 text-[13px] font-semibold text-rose-700 disabled:opacity-50 touch-manipulation"
          >
            <X className="h-4 w-4" /> Quitar
          </button>
        ) : (
          <button
            type="button"
            onClick={onStart}
            disabled={busy}
            className="flex items-center gap-2 rounded-xl bg-brand-gradient px-4 py-2.5 text-[14px] font-bold text-white shadow-hero transition-transform active:scale-[0.97] disabled:opacity-60 touch-manipulation"
          >
            <Play className="h-4 w-4 fill-current" /> {busy ? 'Comenzando…' : 'Comenzar'}
          </button>
        )}
      </div>

      {auto?.kind === 'later' && (
        <p data-auto-start="later" className="mt-2.5 flex items-center gap-1.5 text-[12px] font-semibold text-emerald-700">
          <AlarmClock className="h-3.5 w-3.5 flex-shrink-0" />
          <span className="min-w-0 truncate">{auto.text}</span>
        </p>
      )}
      {auto?.kind === 'due' && (
        error || auto.late ? (
          <p data-auto-start="failed" className="mt-2.5 flex items-center gap-1.5 text-[12px] font-semibold text-rose-700">
            <AlertTriangle className="h-3.5 w-3.5 flex-shrink-0" /> {error ? 'No empezó solo.' : 'No empezó solo. Toca Comenzar.'}
          </p>
        ) : (
          <p data-auto-start="due" className="mt-2.5 flex items-center gap-1.5 text-[12px] font-semibold text-emerald-700">
            <Loader2 className="h-3.5 w-3.5 flex-shrink-0 animate-spin" /> Empezando solo…
          </p>
        )
      )}
      {auto?.kind === 'blocked' && (
        <div data-auto-start="blocked" className="mt-2.5 flex items-start gap-2 rounded-xl bg-amber-50 px-3 py-2 text-[12px] text-amber-900">
          <AlertTriangle className="mt-px h-4 w-4 flex-shrink-0" />
          <span className="min-w-0 flex-1">No empezó solo: tienes otro turno en curso. Termínalo y toca Comenzar.</span>
        </div>
      )}
      {auto?.kind === 'missed' && (
        <div data-auto-start="missed" className="mt-2.5 flex items-start gap-2 rounded-xl bg-amber-50 px-3 py-2 text-[12px] text-amber-900">
          <AlertTriangle className="mt-px h-4 w-4 flex-shrink-0" />
          <span className="min-w-0 flex-1">
            {auto.tooLate
              ? 'No empezó solo: su hora pasó hace más de 3 horas. Si lo hiciste, toca Comenzar.'
              : 'No empezó solo: su hora pasó antes de encender «Comenzar solos a su hora». Si lo vas a hacer, toca Comenzar.'}
          </span>
        </div>
      )}
      {asking && (
        <div className="mt-2.5 flex items-center gap-2 rounded-xl bg-amber-50 px-3 py-2 text-[12px] text-amber-900">
          <AlertTriangle className="h-4 w-4 flex-shrink-0" />
          <span className="min-w-0 flex-1">Es {day ? day.toLowerCase() : 'otro día'} a las {time12(job.time)}. Toca Comenzar otra vez para empezarlo ya.</span>
          <button type="button" onClick={onCancelAsk} className="flex-shrink-0 font-semibold underline underline-offset-2 touch-manipulation">No</button>
        </div>
      )}
      {error && <p className="mt-2 rounded-lg bg-rose-50 px-3 py-2 text-[12px] text-rose-700">{error}</p>}
    </article>
  )
}

export function UpcomingJobs({ mode, companyId, companyName, refreshKey = 0, onStarted, focus = null }: UpcomingJobsProps) {
  const now = useNow(30_000)
  const key = companyId ? `${mode}:${companyId}` : null
  // Lo de cada compañía va con su clave: al cambiar de compañía no se ve nunca lo de la otra
  const [data, setData] = useState<{ key: string; value: UpcomingData } | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [askingId, setAskingId] = useState<string | null>(null)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [openId, setOpenId] = useState<string | null>(null)
  const [undo, setUndo] = useState<UpcomingJobView | null>(null)
  const [setupOpen, setSetupOpen] = useState(false)
  const [expanded, setExpanded] = useState(false)
  /** "Es de …" pide un segundo toque; uno muy seguido (doble toque) no cuenta */
  const [confirmingId, setConfirmingId] = useState<string | null>(null)
  const confirmShownAt = useRef(0)
  const [hintHidden, setHintHidden] = useState(hintHiddenSaved)
  // Sube para volver a pedir la lista (tras leer el buzón o una acción)
  const [reloadKey, setReloadKey] = useState(0)
  const reload = () => setReloadKey(k => k + 1)
  const [autoBusy, setAutoBusy] = useState(false)
  const [autoError, setAutoError] = useState<string | null>(null)
  // Lo último que se vio, para lo que corre fuera del render (la lectura del buzón y los avisos)
  const latest = useRef({ mode, companyId, onStarted, data: null as UpcomingData | null, errors: {} as Record<string, string> })
  /** Los trabajos de la app que ya se mostraron en curso (llegan por la lectura y por el aviso) */
  const announced = useRef(new Set<string>())
  /** Pide leer el buzón ahora (y comenzar los que ya les tocó) */
  const syncNow = useRef<(() => void) | null>(null)

  // «Ver trabajo» en el pantallazo: solo en la pantalla de su compañía (o si
  // llegó sin compañía), nunca en otra. La lista se ve entera y se pide otra
  // vez (la que se ve puede ser de antes del correo)
  const focusHere = focus && (!focus.company || focus.company === companyId) ? focus : null
  const [focusSeen, setFocusSeen] = useState<number | null>(null)
  const [focusDone, setFocusDone] = useState<number | null>(null)
  /** La tarjeta (o la lista, con id null) que se lleva a la vista */
  const [scrollTo, setScrollTo] = useState<{ id: string | null; nonce: number } | null>(null)
  const [glowId, setGlowId] = useState<string | null>(null)
  const sectionRef = useRef<HTMLElement>(null)
  if (focusHere && focusHere.nonce !== focusSeen) {
    setFocusSeen(focusHere.nonce)
    setExpanded(true)
    setReloadKey(k => k + 1)
  }

  useEffect(() => {
    if (!companyId) return
    let cancelled = false
    const requested = `${mode}:${companyId}`
    fetch(`/api/dispatch/jobs?mode=${mode}&companyId=${encodeURIComponent(companyId)}`)
      .then(res => res.json())
      .then(json => {
        if (!cancelled && json.success) setData({ key: requested, value: json.data as UpcomingData })
      })
      .catch(() => { /* sin conexión: se intenta otra vez en la próxima vuelta */ })
    return () => { cancelled = true }
  }, [mode, companyId, refreshKey, reloadKey])

  const current = data && data.key === key ? data.value : null
  const enabled = current?.enabled === true
  const autoSince = current?.autoStartSince ? new Date(current.autoStartSince).getTime() : null
  useEffect(() => {
    latest.current = { mode, companyId, onStarted, data: current, errors }
  })

  // Cuando la lista trae el trabajo del aviso: su hoja abierta y su tarjeta en
  // el medio de la pantalla (debajo); el aviso de varios, la lista a la vista
  if (focusHere && focusDone !== focusHere.nonce && current?.enabled) {
    const found = focusHere.job === null ? null : [...current.jobs, ...current.unassigned].find(j => j.jobNumber === focusHere.job) ?? null
    if (focusHere.job === null || found) {
      setFocusDone(focusHere.nonce)
      setScrollTo({ id: found?.id ?? null, nonce: focusHere.nonce })
      if (found) {
        setOpenId(found.id)
        setGlowId(null)
      }
    }
  }
  useEffect(() => {
    if (!scrollTo) return
    const section = sectionRef.current
    const card = scrollTo.id ? section?.querySelector<HTMLElement>(`[data-upcoming-id="${CSS.escape(scrollTo.id)}"]`) : null
    if (card) card.scrollIntoView({ block: 'center' })
    else section?.scrollIntoView({ block: 'start', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
  }, [scrollTo])
  useEffect(() => {
    if (!glowId) return
    const id = setTimeout(() => setGlowId(null), GLOW_MS)
    return () => clearTimeout(id)
  }, [glowId])

  // Con la dirección configurada: leer el buzón al abrir, cada pocos minutos y
  // al volver a la app (y luego la lista, por si llegó algo)
  useEffect(() => {
    if (!enabled) return
    let stopped = false
    let busy = false
    const tick = () => {
      if (document.visibilityState !== 'visible' || busy) return
      busy = true
      fetch('/api/dispatch/sync', { method: 'POST' })
        .then(res => res.json())
        .then((json: { success?: boolean; data?: SyncData }) => {
          if (!stopped && json.success && json.data) showAutoStarted(json.data)
        })
        .catch(() => { /* sin conexión: la lista que ya se ve sigue */ })
        .finally(() => {
          busy = false
          if (!stopped) setReloadKey(k => k + 1)
        })
    }
    syncNow.current = tick
    const first = setTimeout(tick, 0)
    const id = setInterval(tick, SYNC_EVERY_MS)
    const onVisible = () => {
      if (document.visibilityState === 'visible') tick()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      stopped = true
      syncNow.current = null
      clearTimeout(first)
      clearInterval(id)
      document.removeEventListener('visibilitychange', onVisible)
    }
    // showAutoStarted lee todo de `latest`
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled])

  // «Comenzar solos a su hora» con la app a la vista: cuando a uno le llega su
  // hora se le pide al servidor enseguida (no hay que esperar la revisión de
  // cada pocos minutos) y se repite mientras siga aquí, unos minutos
  useEffect(() => {
    if (!enabled || autoSince === null) return
    const id = setInterval(() => {
      if (document.visibilityState !== 'visible') return
      const { data: shown, mode: shownMode, errors: failed } = latest.current
      if (!shown || (shownMode === 'hourly' && shown.shiftRunning)) return
      const at = Date.now()
      // Uno que no pudo (dice por qué) no se pide a cada rato: lo reintenta la lectura de cada pocos minutos
      const due = shown.jobs.some(job => {
        const pickupAt = job.pickupAt ? new Date(job.pickupAt).getTime() : null
        return pickupAt !== null && at - pickupAt < AUTO_DUE_MS && !failed[job.id]
          && autoStartOf({ pickupAt, cancelled: job.cancelledAt !== null, hasCompany: true }, autoSince, at) === 'due'
      })
      if (due) syncNow.current?.()
    }, AUTO_CHECK_EVERY_MS)
    return () => clearInterval(id)
  }, [enabled, autoSince])

  // Llegó el aviso de un trabajo (public/sw.js): la lista se pide otra vez. Si
  // es uno que empezó solo, de esta compañía, se muestra en curso
  useEffect(() => {
    if (!enabled || !('serviceWorker' in navigator)) return
    const onMessage = (event: MessageEvent) => {
      const message = event.data as { type?: string; kind?: string; alert?: { card?: { number?: string | null; started?: StartedJob } } } | null
      if (message?.type !== 'JOB_ALERT') return
      setReloadKey(k => k + 1)
      const card = message.alert?.card
      if (message.kind === 'started' && card?.started && card.number) announce(card.started, card.number)
    }
    navigator.serviceWorker.addEventListener('message', onMessage)
    return () => navigator.serviceWorker.removeEventListener('message', onMessage)
  }, [enabled])

  useEffect(() => {
    if (!undo) return
    const id = setTimeout(() => setUndo(null), 8000)
    return () => clearTimeout(id)
  }, [undo])

  const setError = (id: string, message: string | null) => {
    setErrors(prev => {
      const next = { ...prev }
      if (message) next[id] = message
      else delete next[id]
      return next
    })
  }

  const withoutJob = (id: string) => {
    setData(prev => prev && { ...prev, value: { ...prev.value, jobs: prev.value.jobs.filter(j => j.id !== id), unassigned: prev.value.unassigned.filter(j => j.id !== id) } })
  }

  /** Uno que empezó solo: si es de esta pantalla (su compañía), se muestra en curso, una sola vez */
  function announce(started: StartedJob, jobNumber: string) {
    const here = latest.current
    if (started.mode !== here.mode || started.companyId !== here.companyId || started.existing) return
    if (announced.current.has(started.entryId)) return
    announced.current.add(started.entryId)
    here.onStarted(started, { jobNumber }, true)
  }

  /** Lo que dijo la lectura del buzón de los que empezaron solos y de los que no pudieron */
  function showAutoStarted(result: SyncData) {
    for (const item of result.started ?? []) announce(item.started, item.jobNumber)
    const shown = latest.current.data
    for (const item of result.failed ?? []) {
      if (shown?.jobs.some(job => job.id === item.upcomingId)) setError(item.upcomingId, item.error)
    }
  }

  const toggleAuto = async () => {
    if (!current || autoBusy) return
    const before = current.autoStartSince
    const on = before === null
    setAutoBusy(true)
    setAutoError(null)
    // Se ve enseguida; la hora exacta la dice el servidor al pedir la lista otra vez
    const setSince = (since: string | null) => setData(prev => prev && { ...prev, value: { ...prev.value, autoStartSince: since } })
    setSince(on ? new Date().toISOString() : null)
    try {
      const res = await fetch('/api/dispatch', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ autoStart: on }),
      })
      const json = await res.json() as { success?: boolean }
      if (!json.success) throw new Error('not saved')
    } catch {
      setSince(before)
      setAutoError('No se pudo guardar. Inténtalo otra vez.')
    } finally {
      setAutoBusy(false)
      reload()
    }
  }

  /** «Comenzar solos a su hora» en una tarjeta de esta compañía */
  const autoOf = (job: UpcomingJobView): AutoNote | null => {
    const pickupAt = job.pickupAt ? new Date(job.pickupAt).getTime() : null
    const state = autoStartOf({ pickupAt, cancelled: job.cancelledAt !== null, hasCompany: true }, autoSince, now)
    if (state === 'later') {
      const text = autoStartLine(job.date, job.time, now)
      return text ? { kind: 'later', text } : null
    }
    if (state === 'missed') return { kind: 'missed', tooLate: pickupAt !== null && now - pickupAt > AUTO_START_LATE_MS }
    if (state !== 'due') return null
    if (mode === 'hourly' && current?.shiftRunning) return { kind: 'blocked' }
    return { kind: 'due', late: pickupAt !== null && now - pickupAt >= AUTO_DUE_MS }
  }

  const start = async (job: UpcomingJobView) => {
    setBusyId(job.id)
    setError(job.id, null)
    try {
      const json = await postAction(job.id, { action: 'start', clientTime: new Date().toISOString() })
      if (!json.success) {
        setError(job.id, json.error ?? 'No se pudo comenzar')
        return
      }
      setAskingId(null)
      setOpenId(null)
      withoutJob(job.id)
      onStarted(json.data as StartedJob, job, false)
    } catch {
      setError(job.id, 'Sin conexión: inténtalo otra vez')
    } finally {
      setBusyId(null)
    }
  }

  const tapStart = (job: UpcomingJobView) => {
    // Falta mucho para la recogida: se pregunta antes (por si fue sin querer)
    const far = job.pickupAt !== null && new Date(job.pickupAt).getTime() - now > ASK_BEFORE_MS
    if (far && askingId !== job.id) {
      setAskingId(job.id)
      return
    }
    void start(job)
  }

  const dismiss = async (job: UpcomingJobView) => {
    setBusyId(job.id)
    setError(job.id, null)
    try {
      const json = await postAction(job.id, { action: 'dismiss' })
      if (!json.success) {
        setError(job.id, json.error ?? 'No se pudo descartar')
        return
      }
      setOpenId(null)
      withoutJob(job.id)
      setUndo(job)
    } catch {
      setError(job.id, 'Sin conexión: inténtalo otra vez')
    } finally {
      setBusyId(null)
    }
  }

  const restore = async () => {
    const job = undo
    setUndo(null)
    if (!job) return
    try {
      await postAction(job.id, { action: 'restore' })
    } catch {
      // Sin conexión: sigue descartado
    } finally {
      reload()
    }
  }

  /** `at`: la hora del toque (event.timeStamp) */
  const askAssign = (job: UpcomingJobView, at: number) => {
    confirmShownAt.current = at
    setConfirmingId(job.id)
  }

  const assign = async (job: UpcomingJobView, at: number) => {
    if (!companyId) return
    if (at - confirmShownAt.current < CONFIRM_GUARD_MS) return
    setConfirmingId(null)
    setBusyId(job.id)
    setError(job.id, null)
    try {
      const json = await postAction(job.id, { action: 'assign', mode, companyId })
      if (!json.success) {
        setError(job.id, json.error ?? 'No se pudo guardar')
        reload()
        return
      }
      reload()
    } catch {
      setError(job.id, 'Sin conexión: inténtalo otra vez')
    } finally {
      setBusyId(null)
    }
  }

  const hideHint = () => {
    setHintHidden(true)
    try {
      localStorage.setItem(HINT_KEY, '1')
    } catch { /* sin almacenamiento disponible */ }
  }

  const setup = setupOpen && (
    <DispatchSetupSheet
      onClose={() => {
        setSetupOpen(false)
        reload()
      }}
    />
  )

  if (!current) return setup || null

  // Aún sin la dirección: la invitación, solo en la compañía que recibiría los trabajos
  if (!current.enabled) {
    if (!current.suggested || hintHidden) return setup || null
    return (
      <>
        <div className="card-depth card-tone-sky flex items-center gap-3 rounded-2xl px-4 py-3">
          <span className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-2xl bg-sky-500 text-white shadow-sm">
            <Mail className="h-5 w-5" />
          </span>
          <button type="button" onClick={() => setSetupOpen(true)} className="min-w-0 flex-1 text-left touch-manipulation">
            <span className="block text-[14px] font-bold text-ink">Recibe tus trabajos por correo</span>
            <span className="block text-[12px] text-ink-2">Los de LPC y Dignitary entran solos aquí, listos para Comenzar</span>
          </button>
          <button type="button" onClick={hideHint} aria-label="Ahora no" className="flex-shrink-0 rounded-lg p-1.5 text-ink-3 hover:bg-ink/[0.06] touch-manipulation">
            <X className="h-4 w-4" />
          </button>
        </div>
        {setup}
      </>
    )
  }

  const { jobs, unassigned, mailDown = [] } = current
  const openJob = [...jobs, ...unassigned].find(j => j.id === openId) ?? null
  // Sin próximos: que su correo se desconectó (si pasó) y la invitación a los avisos (si aún no están activados)
  if (jobs.length === 0 && unassigned.length === 0 && !undo) {
    return (
      <>
        <MailDown providers={mailDown} />
        <JobAlertsPrompt />
        {setup}
      </>
    )
  }

  return (
    <section ref={sectionRef} className="scroll-mt-24 space-y-2.5" aria-label="Trabajos próximos por correo" data-guide="upcoming-jobs">
      <div className="flex items-center gap-2 px-1">
        <Mail className="h-4 w-4 text-sky-600" />
        <h2 className="text-[14px] font-bold text-ink">Próximos</h2>
        {jobs.length > 0 && <span className="rounded-full bg-sky-100 px-2 text-[11px] font-bold leading-5 text-sky-700">{jobs.length}</span>}
        <button type="button" onClick={() => setSetupOpen(true)} className="ml-auto text-[11px] font-medium text-ink-3 underline-offset-2 hover:underline touch-manipulation">
          Llegan por correo
        </button>
      </div>

      <MailDown providers={mailDown} />

      {/* «Comenzar solos a su hora»: uno para todas las compañías (cada trabajo en la suya) */}
      <button
        type="button"
        role="switch"
        aria-checked={autoSince !== null}
        onClick={() => { void toggleAuto() }}
        disabled={autoBusy}
        data-auto-start-switch
        className={`flex w-full items-center gap-2.5 rounded-2xl border px-3 py-2.5 text-left transition-colors duration-300 disabled:opacity-70 touch-manipulation ${autoSince !== null ? 'border-emerald-200 bg-emerald-50' : 'border-ink/[0.08] bg-white'}`}
      >
        <span className={`flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-xl transition-colors duration-300 ${autoSince !== null ? 'bg-emerald-500 text-white' : 'bg-ink/[0.07] text-ink-2'}`}>
          <AlarmClock className="h-4 w-4" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[13px] font-bold text-ink">Comenzar solos a su hora</span>
          <span className="block text-[11px] leading-snug text-ink-2">
            {autoSince !== null ? 'Empiezan a la hora de la recogida, aunque la app esté cerrada' : 'Apagado: tú tocas Comenzar'}
          </span>
        </span>
        <span aria-hidden className={`relative h-6 w-10 flex-shrink-0 rounded-full transition-colors duration-300 ${autoSince !== null ? 'bg-emerald-500' : 'bg-ink/[0.2]'}`}>
          <span className={`absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-white shadow-md transition-transform duration-300 ease-[cubic-bezier(0.34,1.4,0.64,1)] ${autoSince !== null ? 'translate-x-4' : ''}`} />
        </span>
      </button>
      {autoError && <p role="alert" className="px-1 text-[12px] text-rose-700">{autoError}</p>}

      <JobAlertsPrompt />

      {(expanded ? jobs : jobs.slice(0, SHOWN_FIRST)).map(job => (
        <UpcomingCard
          key={job.id}
          job={job}
          glow={glowId === job.id}
          now={now}
          busy={busyId === job.id}
          asking={askingId === job.id}
          error={errors[job.id] ?? null}
          auto={autoOf(job)}
          onOpen={() => setOpenId(job.id)}
          onStart={() => tapStart(job)}
          onCancelAsk={() => setAskingId(null)}
          onDismiss={() => { void dismiss(job) }}
        />
      ))}
      {jobs.length > SHOWN_FIRST && (
        <button
          type="button"
          onClick={() => setExpanded(open => !open)}
          aria-expanded={expanded}
          className="flex w-full items-center justify-center gap-1.5 rounded-xl py-2 text-[13px] font-semibold text-sky-700 hover:bg-sky-50 touch-manipulation"
        >
          <ChevronDown className={`h-4 w-4 transition-transform ${expanded ? 'rotate-180' : ''}`} />
          {expanded ? 'Ver menos' : `Ver ${jobs.length - SHOWN_FIRST} más`}
        </button>
      )}

      {undo && (
        <div role="status" className="keep-light flex items-center gap-3 rounded-2xl bg-ink px-4 py-2.5 dark:ring-1 dark:ring-white/10 text-[13px] text-white">
          <span className="min-w-0 flex-1">Quitaste el trabajo #{undo.jobNumber}</span>
          <button type="button" onClick={() => { void restore() }} className="flex flex-shrink-0 items-center gap-1 font-semibold text-emerald-300 touch-manipulation">
            <Undo2 className="h-3.5 w-3.5" /> Deshacer
          </button>
        </div>
      )}

      {/* Llegaron sin saber de qué compañía son: el chofer lo dice (nunca se adivina) */}
      {unassigned.length > 0 && companyName && (
        <div className="space-y-2 rounded-2xl border border-dashed border-amber-300 bg-amber-50/70 p-3">
          <p className="flex items-center gap-1.5 text-[13px] font-bold text-amber-900">
            <AlertTriangle className="h-4 w-4" /> ¿De qué compañía es?
          </p>
          {autoSince !== null && <p className="text-[12px] text-amber-900">Para que empiece solo a su hora, di de qué compañía es.</p>}
          {unassigned.map(job => (
            <div key={job.id} data-upcoming-id={job.id} className={`rounded-xl bg-white px-3 py-2.5 ring-1 ring-amber-200 ${glowId === job.id ? 'upcoming-glow' : ''}`}>
              <button type="button" onClick={() => setOpenId(job.id)} className="block w-full text-left touch-manipulation">
                <p className="text-[13px] font-semibold text-ink">
                  #{job.jobNumber} · {[dayLabel(job.date, now), time12(job.time)].filter(Boolean).join(' ')}
                </p>
                <p className="truncate text-[12px] text-ink-2">{[job.sourceName, job.vehicle, job.serviceType].filter(Boolean).join(' · ')}</p>
              </button>
              {confirmingId === job.id ? (
                <>
                  <p className="mt-2 text-[12px] font-semibold text-amber-900">¿Seguro que es de {companyName}? Se queda en esa compañía.</p>
                  {/* Cancelar queda donde estaba "Es de …": un doble toque no lo confirma */}
                  <div className="mt-1.5 flex gap-2">
                    <button
                      type="button"
                      onClick={() => setConfirmingId(null)}
                      className="flex-1 rounded-lg border border-ink/[0.12] px-3 py-2 text-[12px] font-semibold text-ink-2 touch-manipulation"
                    >
                      Cancelar
                    </button>
                    <button
                      type="button"
                      onClick={event => { void assign(job, event.timeStamp) }}
                      disabled={busyId === job.id}
                      className="rounded-lg bg-amber-600 px-3 py-2 text-[12px] font-bold text-white disabled:opacity-60 touch-manipulation"
                    >
                      Sí, es de {companyName}
                    </button>
                  </div>
                </>
              ) : (
                <div className="mt-2 flex gap-2">
                  <button
                    type="button"
                    onClick={event => askAssign(job, event.timeStamp)}
                    disabled={busyId === job.id}
                    className="flex-1 rounded-lg bg-amber-500 px-3 py-2 text-[12px] font-bold text-white disabled:opacity-60 touch-manipulation"
                  >
                    Es de {companyName}
                  </button>
                  <button
                    type="button"
                    onClick={() => { void dismiss(job) }}
                    disabled={busyId === job.id}
                    className="rounded-lg border border-ink/[0.12] px-3 py-2 text-[12px] font-semibold text-ink-2 disabled:opacity-60 touch-manipulation"
                  >
                    No es mío
                  </button>
                </div>
              )}
              {errors[job.id] && <p className="mt-1.5 text-[12px] text-rose-700">{errors[job.id]}</p>}
            </div>
          ))}
        </div>
      )}

      {openJob && (
        <UpcomingJobSheet
          job={openJob}
          now={now}
          busy={busyId === openJob.id}
          error={errors[openJob.id] ?? null}
          canStart={jobs.some(j => j.id === openJob.id)}
          autoLine={(() => {
            const note = jobs.some(j => j.id === openJob.id) ? autoOf(openJob) : null
            return note?.kind === 'later' ? note.text : null
          })()}
          onStart={() => { void start(openJob) }}
          onDismiss={() => { void dismiss(openJob) }}
          onClose={() => {
            setOpenId(null)
            // La del aviso: al cerrar su hoja se ve dónde quedó, iluminada un momento
            if (scrollTo?.id !== openJob.id) return
            setScrollTo(null)
            setGlowId(openJob.id)
            const card = sectionRef.current?.querySelector<HTMLElement>(`[data-upcoming-id="${CSS.escape(openJob.id)}"]`)
            card?.scrollIntoView({ block: 'nearest', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
          }}
        />
      )}
      {setup}
    </section>
  )
}
