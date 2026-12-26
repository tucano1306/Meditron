'use client'

import { useEffect, useState, type ComponentType, type ReactNode } from 'react'
import { usePathname } from 'next/navigation'
import { BellRing, Bus, CalendarClock, Car, Clock, Volume2, X, XCircle } from 'lucide-react'
import type { AlertCard } from '@/lib/push'
import { alertSoundReady, startRinging, unlockAlertSound, type RingStyle } from '@/lib/alert-sound'

// El pantallazo de un trabajo que llega con la app abierta, como en las apps de
// delivery: ocupa la pantalla con lo que te toca, la hora y de dónde a dónde, y
// suena un timbre y vibra hasta tocar «Ver trabajo» o «Cerrar». El aviso llega
// por public/sw.js; con la app cerrada lo muestra el teléfono (una app web no
// se puede abrir sola). Al tocar ese aviso, o al abrir la app con avisos sin
// ver, sale también el pantallazo, sin timbre: ya sonó el del teléfono. Se
// monta una vez en el layout.

type AlertKind = 'job' | 'cancel' | 'time' | 'summary' | 'test'

interface ShownAlert {
  readonly id: number
  readonly kind: AlertKind
  readonly title: string
  readonly tag: string | null
  readonly url: string
  readonly card: AlertCard | null
  /** Sin timbre: el aviso del teléfono ya sonó (se tocó o se abrió la app después) */
  readonly quiet: boolean
}

const KINDS = new Set<string>(['job', 'cancel', 'time', 'summary', 'test'])
/** Si llegan muchos juntos, los más nuevos */
const MAX_QUEUE = 5
let nextId = 0

/** El aviso que pasó el service worker, si está completo */
function shownAlertOf(value: unknown, quiet = false): ShownAlert | null {
  if (!value || typeof value !== 'object') return null
  const raw = value as Record<string, unknown>
  if (typeof raw.kind !== 'string' || !KINDS.has(raw.kind)) return null
  // Solo pantallas de la app
  if (typeof raw.url !== 'string' || !raw.url.startsWith('/') || raw.url.startsWith('//')) return null
  nextId += 1
  return {
    id: nextId,
    kind: raw.kind as AlertKind,
    title: typeof raw.title === 'string' ? raw.title : 'Meditron',
    tag: typeof raw.tag === 'string' ? raw.tag : null,
    url: raw.url,
    card: raw.card && typeof raw.card === 'object' ? raw.card as AlertCard : null,
    quiet,
  }
}

/** El mismo aviso (un trabajo tiene siempre la misma etiqueta) */
function sameAlert(a: ShownAlert, b: ShownAlert): boolean {
  return a.tag !== null && a.tag === b.tag
}

/** Los que estaban esperando van detrás de lo que ya se ve, sin repetir */
function withWaiting(prev: readonly ShownAlert[], found: readonly ShownAlert[]): ShownAlert[] {
  const next = [...prev]
  for (const alert of found) {
    if (!next.some(earlier => sameAlert(earlier, alert))) next.push(alert)
  }
  return next.slice(0, MAX_QUEUE)
}

/** Donde public/sw.js deja el aviso que se tocó para abrir la app */
const PREFS_CACHE = 'meditron-prefs'
const OPENED_URL = '/prefs/opened-alert'
/** Lo que puede tardar en abrirse la app después de tocar el aviso */
const OPENED_FRESH_MS = 2 * 60_000

/** El aviso que se tocó para abrir la app, una sola vez */
async function takeOpenedAlert(): Promise<ShownAlert | null> {
  if (typeof caches === 'undefined') return null
  try {
    const cache = await caches.open(PREFS_CACHE)
    const saved = await cache.match(OPENED_URL)
    if (!saved) return null
    await cache.delete(OPENED_URL)
    const { alert, openedAt } = await saved.json() as { alert?: unknown; openedAt?: unknown }
    if (typeof openedAt !== 'number' || Date.now() - openedAt > OPENED_FRESH_MS) return null
    return shownAlertOf(alert, true)
  } catch {
    return null
  }
}

/** Los avisos que siguen en el teléfono sin ver, los más nuevos primero */
async function waitingAlerts(): Promise<ShownAlert[]> {
  try {
    const registration = await navigator.serviceWorker.getRegistration()
    const list = await registration?.getNotifications() ?? []
    const timeOf = (notification: Notification) => (notification as Notification & { timestamp?: number }).timestamp ?? 0
    return [...list]
      .sort((a, b) => timeOf(b) - timeOf(a))
      .map(notification => shownAlertOf((notification.data as { alert?: unknown } | null)?.alert, true))
      .filter((alert): alert is ShownAlert => alert !== null)
  } catch {
    return []
  }
}

/** Sin sesión todavía no: el pantallazo espera a que entres */
function isAuthPage(pathname: string | null): boolean {
  return /^\/(?:login|register)(?:\/|$)/.test(pathname ?? '')
}

/** El aviso del teléfono del mismo trabajo ya no hace falta */
function closeSystemAlert(tag: string | null): Promise<void> {
  if (!tag || !('serviceWorker' in navigator)) return Promise.resolve()
  const closing = navigator.serviceWorker.getRegistration()
    .then(registration => registration?.getNotifications({ tag }))
    .then(list => list?.forEach(notification => notification.close()))
    .catch(() => undefined)
  // Sin esperar de más si el teléfono tarda en contestar
  return Promise.race([closing, new Promise<void>(resolve => setTimeout(resolve, 600))])
}

interface Theme {
  readonly screen: string
  readonly glow: string
  readonly accent: string
  readonly chip: string
  readonly button: string
  /** El borde del botón con el foco (sale solo, sin haber tocado la app) */
  readonly focus: string
  readonly Icon: ComponentType<{ className?: string }>
}

const NEW_THEME: Theme = {
  screen: 'from-emerald-500 via-emerald-600 to-teal-900',
  glow: 'bg-white/25',
  accent: 'text-emerald-600',
  chip: 'bg-emerald-50 text-emerald-800',
  button: 'bg-emerald-600 shadow-emerald-700/30',
  focus: 'focus-visible:ring-emerald-300',
  Icon: BellRing,
}
const TIME_THEME: Theme = {
  screen: 'from-amber-400 via-orange-500 to-orange-900',
  glow: 'bg-white/25',
  accent: 'text-orange-600',
  chip: 'bg-orange-50 text-orange-800',
  button: 'bg-orange-600 shadow-orange-700/30',
  focus: 'focus-visible:ring-orange-300',
  Icon: CalendarClock,
}
const CANCEL_THEME: Theme = {
  screen: 'from-rose-500 via-rose-600 to-rose-950',
  glow: 'bg-white/25',
  accent: 'text-rose-600',
  chip: 'bg-rose-50 text-rose-800',
  button: 'bg-rose-600 shadow-rose-700/30',
  focus: 'focus-visible:ring-rose-300',
  Icon: XCircle,
}

function themeOf(kind: AlertKind): Theme {
  if (kind === 'time') return TIME_THEME
  return kind === 'cancel' ? CANCEL_THEME : NEW_THEME
}

/** Trabajo nuevo: el timbre que se repite; cancelado u otra hora: dos notas */
function ringStyleOf(kind: AlertKind): RingStyle {
  return kind === 'cancel' || kind === 'time' ? 'chime' : 'ring'
}

/** "🔔 4 trabajos nuevos" → "¡4 trabajos nuevos!" */
function headingOf(alert: ShownAlert): string {
  switch (alert.kind) {
    case 'job': return '¡Nuevo trabajo!'
    case 'test': return '¡Así te avisa Meditron!'
    case 'time': return 'Cambió la hora'
    case 'cancel': return 'Cancelaron un trabajo'
    default: return `¡${alert.title.replace(/^[^\p{L}\p{N}]+/u, '')}!`
  }
}

function primaryLabelOf(kind: AlertKind): string {
  switch (kind) {
    case 'test': return 'Listo'
    case 'cancel': return 'Ver próximos'
    case 'summary': return 'Ver trabajos'
    default: return 'Ver trabajo'
  }
}

function Row({ icon: Icon, children }: { readonly icon: ComponentType<{ className?: string }>; readonly children: ReactNode }) {
  return (
    <p className="flex items-center gap-3 text-[16px] font-semibold text-ink">
      <Icon className="h-5 w-5 flex-shrink-0 text-ink-3" />
      <span className="min-w-0 flex-1 truncate">{children}</span>
    </p>
  )
}

function Route({ from, to }: { readonly from: string | null; readonly to: string | null }) {
  if (!from && !to) return null
  return (
    <div className="flex gap-3">
      <div className="flex w-5 flex-shrink-0 flex-col items-center py-[7px]">
        <span className="h-2.5 w-2.5 rounded-full bg-ink" />
        {from && to && <span className="my-1 w-0.5 flex-1 bg-ink/25" />}
        {from && to && <span className="h-2.5 w-2.5 bg-ink" />}
      </div>
      <div className="min-w-0 flex-1 space-y-2 text-[16px] font-semibold text-ink">
        {from && <p className="truncate">{from}</p>}
        {to && <p className="truncate">{to}</p>}
      </div>
    </div>
  )
}

/** Lo del trabajo en la tarjeta blanca, según el aviso */
function Details({ alert, theme }: { readonly alert: ShownAlert; readonly theme: Theme }) {
  const card = alert.card
  if (!card) return <p className="text-[15px] font-semibold text-ink-2">Ábrelo en Próximos para verlo.</p>
  const VehicleIcon = /sprinter|bus|coach/i.test(card.vehicle ?? '') ? Bus : Car

  if (alert.kind === 'summary') {
    return (
      <div className="space-y-3">
        <div className="flex flex-wrap gap-1.5">
          {(card.numbers ?? []).map(number => (
            <span key={number} className="rounded-lg bg-ink/[0.06] px-2.5 py-1 font-mono text-[14px] font-bold text-ink">#{number}</span>
          ))}
        </div>
        <p className="text-[14px] text-ink-2">Están en Próximos, con todos sus datos.</p>
      </div>
    )
  }

  if (alert.kind === 'cancel') {
    return (
      <div className="space-y-3">
        <p className="text-[22px] font-extrabold leading-tight text-ink">{card.when ? `Era ${card.when.replace(/^Hoy|^Mañana/, word => word.toLowerCase())}` : 'Ya no tienes que hacerlo'}</p>
        <Route from={card.from} to={card.to} />
      </div>
    )
  }

  return (
    <div className="space-y-4">
      {alert.kind === 'time' ? (
        <div>
          <p className={`text-[13px] font-bold uppercase tracking-wide ${theme.accent}`}>Ahora</p>
          <p className="text-[30px] font-black leading-tight tracking-tight text-ink">{card.when ?? 'Sin hora'}</p>
          {card.before && <p className="mt-0.5 text-[15px] text-ink-3 line-through">Antes: {card.before}</p>}
        </div>
      ) : card.amount && (
        <div>
          {card.amountLabel && <p className={`text-[13px] font-bold uppercase tracking-wide ${theme.accent}`}>{card.amountLabel}</p>}
          <p className="text-[48px] font-black leading-none tracking-tight text-ink">{card.amount}</p>
          {card.amountNote && <p className="mt-1.5 text-[14px] font-medium text-ink-2">{card.amountNote}</p>}
        </div>
      )}
      <div className="space-y-3 border-t border-ink/[0.08] pt-4">
        {alert.kind !== 'time' && card.when && <Row icon={Clock}>{card.when}</Row>}
        {card.vehicle && <Row icon={VehicleIcon}>{card.vehicle}</Row>}
        <Route from={card.from} to={card.to} />
      </div>
    </div>
  )
}

export function JobAlertScreen() {
  const [queue, setQueue] = useState<ShownAlert[]>([])
  const [needsTap, setNeedsTap] = useState(false)
  const pathname = usePathname()
  const current = queue[0] ?? null

  // Llega el aviso de un trabajo con la app a la vista: sale el pantallazo
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return
    const onMessage = (event: MessageEvent) => {
      const data = event.data as { type?: unknown; alert?: unknown } | null
      if (data?.type === 'JOB_ALERT_OPENED') {
        // Se tocó el aviso del teléfono con la app ya abierta en su pantalla
        const opened = shownAlertOf(data.alert, true)
        if (opened) setQueue(prev => withWaiting(prev, [opened]))
        return
      }
      if (data?.type !== 'JOB_ALERT' || document.visibilityState !== 'visible') return
      const alert = shownAlertOf(data.alert)
      if (!alert) return
      setQueue(prev => [alert, ...prev.filter(earlier => !sameAlert(earlier, alert))].slice(0, MAX_QUEUE))
    }
    navigator.serviceWorker.addEventListener('message', onMessage)
    return () => navigator.serviceWorker.removeEventListener('message', onMessage)
  }, [])

  // Al abrir la app o volver a ella: el aviso que se tocó y los que siguen sin
  // ver en el teléfono
  useEffect(() => {
    if (!('serviceWorker' in navigator) || isAuthPage(pathname)) return
    let active = true
    const catchUp = () => {
      if (document.visibilityState !== 'visible') return
      void Promise.all([takeOpenedAlert(), waitingAlerts()]).then(([opened, waiting]) => {
        const found = opened ? [opened, ...waiting] : waiting
        if (active && found.length > 0) setQueue(prev => withWaiting(prev, found))
      })
    }
    catchUp()
    document.addEventListener('visibilitychange', catchUp)
    return () => {
      active = false
      document.removeEventListener('visibilitychange', catchUp)
    }
  }, [pathname])

  // Suena y vibra mientras se ve; si se sale de la app, se calla
  const currentId = current?.id ?? null
  const ringStyle = current && !current.quiet ? ringStyleOf(current.kind) : null
  useEffect(() => {
    if (currentId === null || !ringStyle) return
    let active = true
    let stop: (() => void) | null = null
    alertSoundReady().then(ready => {
      if (!active) return
      setNeedsTap(!ready)
      stop = startRinging(ringStyle)
    }, () => undefined)
    const onHidden = () => {
      if (document.visibilityState !== 'visible') stop?.()
    }
    document.addEventListener('visibilitychange', onHidden)
    return () => {
      active = false
      stop?.()
      document.removeEventListener('visibilitychange', onHidden)
    }
  }, [currentId, ringStyle])

  /** «Cerrar»: el siguiente, si llegó más de uno */
  const dismiss = () => {
    if (!current) return
    void closeSystemAlert(current.tag)
    setQueue(prev => prev.slice(1))
  }

  useEffect(() => {
    if (currentId === null) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.stopPropagation()
      void closeSystemAlert(queue[0]?.tag ?? null)
      setQueue(prev => prev.slice(1))
    }
    globalThis.addEventListener('keydown', onKey, true)
    return () => globalThis.removeEventListener('keydown', onKey, true)
  }, [currentId, queue])

  if (!current) return null

  /**
   * «Ver trabajo»: la pantalla de su compañía (se abre otra vez para que quede
   * elegida). Primero se quitan los avisos del teléfono de esa pantalla: al
   * cambiar de página se cortaría. Los de otra compañía siguen en la fila.
   */
  const open = () => {
    const alert = current
    const seen = alert.kind === 'test' ? [alert] : queue.filter(other => other.kind !== 'test' && other.url === alert.url)
    setQueue(queue.filter(other => !seen.includes(other)))
    void Promise.all(seen.map(other => closeSystemAlert(other.tag))).then(() => {
      if (alert.kind === 'test') return
      const target = new URL(alert.url, globalThis.location.origin)
      if (target.origin !== globalThis.location.origin) return
      // Ya estás en su pantalla (se abrió al tocar el aviso): no hace falta abrirla otra vez
      if (target.pathname === globalThis.location.pathname && target.search === globalThis.location.search) return
      globalThis.location.assign(target.href)
    })
  }

  const unmute = () => {
    unlockAlertSound()
    setNeedsTap(false)
  }

  const theme = themeOf(current.kind)
  const { Icon } = theme
  const card = current.card
  const more = queue.length - 1
  const subtitle = current.kind === 'test' ? 'Es una prueba: así llega cada trabajo' : card?.company ?? null

  return (
    <div
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="job-alert-heading"
      className={`keep-light fixed inset-0 z-[10010] overflow-y-auto bg-gradient-to-b ${theme.screen} text-white`}
    >
      <div className="mx-auto flex min-h-full w-full max-w-md flex-col px-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-[max(1rem,env(safe-area-inset-top))]">
        <div className="flex items-center gap-2">
          <span className="rounded-full bg-white/15 px-3 py-1 text-[12px] font-bold uppercase tracking-wider">Meditron</span>
          {more > 0 && <span className="rounded-full bg-white px-2.5 py-1 text-[12px] font-extrabold text-ink">+{more} más</span>}
          <button type="button" onClick={dismiss} aria-label="Cerrar" className="ml-auto rounded-full bg-white/15 p-2.5 text-white outline-none hover:bg-white/25 focus-visible:ring-2 focus-visible:ring-white touch-manipulation">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex flex-1 flex-col items-center justify-center py-2">
          <div className="relative flex h-32 w-32 items-center justify-center">
            <span className={`alert-pulse absolute inset-0 rounded-full ${theme.glow}`} />
            <span className={`alert-pulse alert-pulse-late absolute inset-0 rounded-full ${theme.glow}`} />
            <span className="relative flex h-28 w-28 items-center justify-center rounded-full bg-white shadow-2xl">
              <Icon className={`h-14 w-14 ${theme.accent} alert-shake`} />
            </span>
          </div>
          <h2 id="job-alert-heading" className="mt-5 text-center text-[32px] font-black leading-tight tracking-tight">{headingOf(current)}</h2>
          {subtitle && <p className="mt-1 text-center text-[16px] font-semibold text-white/90">{subtitle}</p>}
          {needsTap && !current.quiet && (
            <button type="button" onClick={unmute} className="mt-3 flex items-center gap-2 rounded-full bg-white px-4 py-2 text-[14px] font-bold text-ink shadow-lg outline-none focus-visible:ring-4 focus-visible:ring-white/50 touch-manipulation">
              <Volume2 className="h-4 w-4" /> Toca para oír el timbre
            </button>
          )}
        </div>

        <div key={current.id} className="alert-in rounded-[28px] bg-white p-5 text-ink shadow-2xl">
          {(card?.number || current.kind === 'test') && (
            <div className="mb-3 flex items-center gap-2">
              {current.kind === 'test' && <span className="rounded-full bg-amber-100 px-2.5 py-1 text-[12px] font-extrabold uppercase tracking-wide text-amber-800">Prueba</span>}
              {card?.number && <span className={`rounded-full px-2.5 py-1 font-mono text-[13px] font-bold ${theme.chip}`}>#{card.number}</span>}
            </div>
          )}
          <Details alert={current} theme={theme} />
          <button
            type="button"
            onClick={open}
            autoFocus
            className={`mt-5 flex w-full items-center justify-center gap-2 rounded-2xl py-4 text-[18px] font-extrabold text-white shadow-lg outline-none transition-transform focus-visible:ring-4 active:scale-[0.98] touch-manipulation ${theme.button} ${theme.focus}`}
          >
            {primaryLabelOf(current.kind)}
          </button>
        </div>

        {current.kind === 'test' ? (
          <p className="mt-3 text-center text-[13px] font-medium text-white/85">Suena con el volumen de multimedia del teléfono.</p>
        ) : (
          <button type="button" onClick={dismiss} className="mt-3 w-full rounded-2xl bg-white/15 py-3 text-[15px] font-bold text-white outline-none hover:bg-white/25 focus-visible:ring-2 focus-visible:ring-white touch-manipulation">
            Cerrar
          </button>
        )}
      </div>
    </div>
  )
}
