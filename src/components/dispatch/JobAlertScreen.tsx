'use client'

import { useEffect, useRef, useState, type ComponentType, type ReactNode } from 'react'
import { usePathname } from 'next/navigation'
import { ArrowRight, Banknote, BellRing, Bus, CalendarClock, Car, ChevronRight, Clock, Star, Volume2, X, XCircle } from 'lucide-react'
import { openClientHistory } from '@/components/history/open-history'
import { RepeatStars } from '@/components/ui/RepeatStars'
import { explodeTip, popBadge } from '@/components/ui/tip-explosion'
import { PassengerRatingLine, usePassengerRating } from '@/components/PassengerRating'
import type { AlertCard } from '@/lib/push'
import { alertSoundReady, startRinging, unlockAlertSound, type RingStyle } from '@/lib/alert-sound'
import { tipTimesLabel, tripNumberLabel } from '@/lib/client-history'
import { openJobScreen } from '@/lib/job-focus'
import { formatCurrency } from '@/lib/utils'

// El pantallazo de un trabajo que llega con la app abierta, como en las apps de
// delivery: ocupa la pantalla con lo que te toca, la hora y de dónde a dónde, y
// suena un timbre y vibra hasta tocar «Ver trabajo» o «Cerrar». Si llegan
// varios, se ven todos en la misma pantalla, cada uno con su «Ver trabajo», que
// abre ese trabajo en la pantalla de su compañía. El aviso llega por
// public/sw.js; con la app cerrada lo muestra el teléfono (una app web no se
// puede abrir sola). Al tocar ese aviso, o al abrir la app con avisos sin ver,
// sale también el pantallazo, sin timbre: ya sonó el del teléfono. Si el
// trabajo nuevo es de un cliente que ya llevaste en su compañía, lo dice arriba
// con sus estrellas (una por viaje, contando este) y, si te dio propina antes,
// su marca verde explota al salir; «Ver sus viajes» abre su historial. Se monta
// una vez en el layout.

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
  screen: 'bg-[#047857]',
  glow: 'bg-white/25',
  accent: 'text-emerald-600',
  chip: 'bg-emerald-50 text-emerald-800',
  button: 'bg-emerald-600 shadow-emerald-700/30',
  focus: 'focus-visible:ring-emerald-300',
  Icon: BellRing,
}
const TIME_THEME: Theme = {
  screen: 'bg-[#c2410c]',
  glow: 'bg-white/25',
  accent: 'text-orange-600',
  chip: 'bg-orange-50 text-orange-800',
  button: 'bg-orange-600 shadow-orange-700/30',
  focus: 'focus-visible:ring-orange-300',
  Icon: CalendarClock,
}
const CANCEL_THEME: Theme = {
  screen: 'bg-[#be123c]',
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
    case 'summary': return 'Ver trabajos'
    default: return 'Ver trabajo'
  }
}

/** Varios a la vez: "¡3 trabajos nuevos!" o, si hay de otra clase, "3 avisos de trabajos" */
function headingOfMany(alerts: readonly ShownAlert[]): string {
  const jobs = alerts.filter(alert => alert.kind === 'job').length
  return jobs === alerts.length ? `¡${jobs} trabajos nuevos!` : `${alerts.length} avisos de trabajos`
}

/** En la lista de varios: qué aviso es cada uno */
function kindLabelOf(kind: AlertKind): string {
  switch (kind) {
    case 'job': return 'Nuevo'
    case 'time': return 'Cambió la hora'
    case 'cancel': return 'Cancelado'
    case 'summary': return 'Varios'
    default: return 'Prueba'
  }
}

/** Un cliente que ya llevaste, como lo trae el aviso de un trabajo nuevo */
interface AlertRepeat {
  /** Sus viajes contigo contando este (2 o más) */
  readonly trips: number
  /** En cuántos de los de antes te dio propina y cuánto */
  readonly tips: number
  readonly tipTotal: number
  /** El próximo, para abrir su historial (la prueba no tiene) */
  readonly upcomingId: string | null
}

/**
 * Sus viajes contando este. Un aviso que llegó antes de esta versión traía las
 * veces de antes (`repeats`): con este, una más
 */
function tripsOf(card: AlertCard): number {
  if (card.clientTrips !== undefined) return Number(card.clientTrips)
  const legacy = (card as { repeats?: unknown }).repeats
  return legacy === undefined ? Number.NaN : Number(legacy) + 1
}

/** Lo del cliente que repites, si el aviso es de un trabajo nuevo (o la prueba) y está bien */
function repeatOf(alert: ShownAlert): AlertRepeat | null {
  const card = alert.card
  if (!card || (alert.kind !== 'job' && alert.kind !== 'test')) return null
  const trips = tripsOf(card)
  if (!Number.isInteger(trips) || trips < 2 || trips > 100_000) return null
  const legacy = card as { repeatTips?: unknown; repeatTipTotal?: unknown }
  const tips = Number(card.clientTips ?? legacy.repeatTips)
  const tipTotal = Number(card.clientTipTotal ?? legacy.repeatTipTotal)
  const tipped = Number.isInteger(tips) && tips > 0 && tips < trips && Number.isFinite(tipTotal) && tipTotal > 0
  const upcomingId = typeof card.upcomingId === 'string' && /^[\w-]{1,64}$/.test(card.upcomingId) ? card.upcomingId : null
  return { trips, tips: tipped ? tips : 0, tipTotal: tipped ? tipTotal : 0, upcomingId }
}

/** El próximo de un aviso de trabajo nuevo (para leer el rating de su pasajero); la prueba no tiene */
function upcomingIdOf(alert: ShownAlert): string | null {
  const id = alert.kind === 'job' ? alert.card?.upcomingId : undefined
  return typeof id === 'string' && /^[\w-]{1,64}$/.test(id) ? id : null
}

/** En el resumen de varios: los números que son de un cliente que ya llevaste */
function repeatNumbersOf(card: AlertCard): ReadonlySet<string> {
  const numbers = new Set(card.numbers ?? [])
  const repeats = Array.isArray(card.repeatNumbers) ? card.repeatNumbers : []
  return new Set(repeats.filter((n): n is string => typeof n === 'string' && numbers.has(n)))
}

/** Un número del resumen; si es de un cliente que ya llevaste, en dorado y con su estrella */
function NumberChip({ number, repeat, compact }: { readonly number: string; readonly repeat: boolean; readonly compact: boolean }) {
  const size = compact ? 'px-2 py-0.5 text-[13px]' : 'px-2.5 py-1 text-[14px]'
  if (!repeat) return <span className={`rounded-lg bg-ink/[0.06] font-mono font-bold text-ink ${size}`}>#{number}</span>
  return (
    <span data-alert-repeat-number="" title="Cliente repetido" className={`inline-flex items-center gap-1 rounded-lg bg-amber-50 font-mono font-bold text-amber-800 ring-1 ring-amber-300 ${size}`}>
      <Star className="h-3.5 w-3.5 fill-current text-amber-500" aria-hidden />#{number}
    </span>
  )
}

/** La primera marca explota cuando la tarjeta ya subió; si hay varias, una tras otra */
const BOOM_AFTER_MS = 650
const BOOM_STAGGER_MS = 700

interface RepeatBannerProps {
  readonly repeat: AlertRepeat
  readonly compact: boolean
  /** Cuándo explota su marca de propina */
  readonly boomAfter: number
  /** «Ver sus viajes» (null: sin historial) */
  readonly onHistory: (() => void) | null
}

/** «¡Cliente repetido!»: sus estrellas (sus viajes contando este), lo que te dio de propina antes (la marca explota) y sus viajes */
function RepeatBanner({ repeat, compact, boomAfter, onHistory }: RepeatBannerProps) {
  const tipRef = useRef<HTMLSpanElement>(null)
  const tipped = repeat.tips > 0
  useEffect(() => {
    if (!tipped) return
    const timer = window.setTimeout(() => {
      const el = tipRef.current
      if (!el) return
      explodeTip(el, `+${formatCurrency(repeat.tipTotal)}`)
      popBadge(el)
    }, boomAfter)
    return () => window.clearTimeout(timer)
  }, [tipped, repeat.tipTotal, boomAfter])

  const mark = tipped && (
    <span
      ref={tipRef}
      data-tip-mark=""
      className={`inline-flex flex-shrink-0 items-center gap-1 rounded-full bg-emerald-500/[0.14] font-extrabold tabular-nums text-emerald-700 ring-1 ring-emerald-500/40 ${compact ? 'px-2 py-0.5 text-[13px]' : 'px-2.5 py-1 text-[16px]'}`}
    >
      <Banknote className={compact ? 'h-3.5 w-3.5' : 'h-4 w-4'} aria-hidden />
      {formatCurrency(repeat.tipTotal)}
    </span>
  )

  if (compact) {
    return (
      <div data-alert-repeat={repeat.trips} data-alert-repeat-tips={tipped ? repeat.tips : undefined} className="mt-2.5 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-xl bg-amber-50 px-3 py-2 ring-1 ring-amber-300">
        <RepeatStars count={repeat.trips} size="sm" labelled={false} />
        <span className="text-[14px] font-extrabold text-amber-800">Cliente repetido</span>
        {mark}
      </div>
    )
  }
  return (
    <div data-alert-repeat={repeat.trips} data-alert-repeat-tips={tipped ? repeat.tips : undefined} className="mb-4 rounded-2xl bg-amber-50 p-3.5 ring-1 ring-amber-300">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <RepeatStars count={repeat.trips} size="md" labelled={false} />
        <p className="text-[18px] font-black leading-tight text-amber-800">¡Cliente repetido!</p>
      </div>
      <p className="mt-1 text-[14px] font-semibold text-ink-2">{tripNumberLabel(repeat.trips)}</p>
      {tipped && (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          {mark}
          <span className="text-[14px] font-bold text-emerald-800">{tipTimesLabel(repeat.tips)}</span>
        </div>
      )}
      {onHistory && (
        <button
          type="button"
          onClick={onHistory}
          className="mt-2.5 inline-flex items-center gap-0.5 rounded-lg text-[15px] font-bold text-brand outline-none focus-visible:ring-2 focus-visible:ring-brand/40 touch-manipulation"
        >
          Ver sus viajes <ChevronRight className="h-4 w-4" aria-hidden />
        </button>
      )}
    </div>
  )
}

/** El número del trabajo del aviso (de su tarjeta o de su etiqueta "job-…"), para abrirlo */
function jobNumberOf(alert: ShownAlert): string | null {
  if (alert.kind !== 'job' && alert.kind !== 'time' && alert.kind !== 'cancel') return null
  return alert.card?.number ?? (alert.tag?.startsWith('job-') ? alert.tag.slice(4) : null)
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

/** "Era hoy · 9:30 AM": la hora del trabajo que cancelaron */
function wasWhen(when: string | null): string {
  return when ? `Era ${when.replace(/^Hoy|^Mañana/, word => word.toLowerCase())}` : 'Ya no tienes que hacerlo'
}

/** Lo del trabajo en la tarjeta blanca, según el aviso */
function Details({ alert, theme }: { readonly alert: ShownAlert; readonly theme: Theme }) {
  const card = alert.card
  if (!card) return <p className="text-[15px] font-semibold text-ink-2">Ábrelo en Próximos para verlo.</p>
  const VehicleIcon = /sprinter|bus|coach/i.test(card.vehicle ?? '') ? Bus : Car

  if (alert.kind === 'summary') {
    const repeats = repeatNumbersOf(card)
    return (
      <div className="space-y-3">
        <div className="flex flex-wrap gap-1.5">
          {(card.numbers ?? []).map(number => <NumberChip key={number} number={number} repeat={repeats.has(number)} compact={false} />)}
        </div>
        {repeats.size > 0 && (
          <p className="flex items-center gap-1.5 text-[14px] font-bold text-amber-800">
            <Star className="h-4 w-4 flex-shrink-0 fill-current text-amber-500" aria-hidden />
            {repeats.size === 1 ? 'Uno es de un cliente que ya llevaste' : `${repeats.size} son de clientes que ya llevaste`}
          </p>
        )}
        <p className="text-[14px] text-ink-2">Están en Próximos, con todos sus datos.</p>
      </div>
    )
  }

  if (alert.kind === 'cancel') {
    return (
      <div className="space-y-3">
        <p className="text-[22px] font-extrabold leading-tight text-ink">{wasWhen(card.when)}</p>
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

/** En la lista de varios, arriba a la derecha: lo que te toca */
function CompactHeadline({ alert, theme }: { readonly alert: ShownAlert; readonly theme: Theme }) {
  const card = alert.card
  if (!card?.amount || alert.kind === 'cancel' || alert.kind === 'summary') return null
  return (
    <div className="flex-shrink-0 text-right">
      {card.amountLabel && <p className={`text-[11px] font-bold uppercase tracking-wide ${theme.accent}`}>{card.amountLabel}</p>}
      <p className="text-[26px] font-black leading-none tracking-tight text-ink">{card.amount}</p>
    </div>
  )
}

/** En la lista de varios: lo del trabajo en dos renglones (se ven dos o tres sin bajar) */
function CompactDetails({ alert, theme }: { readonly alert: ShownAlert; readonly theme: Theme }) {
  const card = alert.card
  if (!card) return <p className="mt-2 text-[14px] font-semibold text-ink-2">Ábrelo en Próximos para verlo.</p>
  if (alert.kind === 'summary') {
    const repeats = repeatNumbersOf(card)
    return (
      <div className="mt-2.5 flex flex-wrap gap-1.5">
        {(card.numbers ?? []).map(number => <NumberChip key={number} number={number} repeat={repeats.has(number)} compact />)}
      </div>
    )
  }
  const VehicleIcon = /sprinter|bus|coach/i.test(card.vehicle ?? '') ? Bus : Car
  let when: ReactNode = card.when
  // La hora nueva, en el color del aviso, y debajo la de antes tachada
  if (alert.kind === 'time') when = <span className={`font-extrabold ${theme.accent}`}>{card.when ?? 'Sin hora'}</span>
  else if (alert.kind === 'cancel') when = wasWhen(card.when)
  return (
    <div className="mt-2.5 space-y-1.5 text-[15px] font-semibold text-ink">
      {(when || card.vehicle) && (
        <p className="flex min-w-0 items-center gap-1.5">
          {when && <Clock className="h-4 w-4 flex-shrink-0 text-ink-3" />}
          {when && <span className="min-w-0 truncate">{when}</span>}
          {when && card.vehicle && <span className="flex-shrink-0 text-ink-3">·</span>}
          {card.vehicle && <VehicleIcon className="h-4 w-4 flex-shrink-0 text-ink-3" />}
          {card.vehicle && <span className="min-w-0 truncate">{card.vehicle}</span>}
        </p>
      )}
      {alert.kind === 'time' && card.before && <p className="truncate pl-[22px] text-[13px] font-medium text-ink-3 line-through">Antes: {card.before}</p>}
      {(card.from || card.to) && (
        <p className="flex min-w-0 items-center gap-1.5">
          <span className="h-2 w-2 flex-shrink-0 rounded-full bg-ink" />
          {card.from && <span className="min-w-0 truncate">{card.from}</span>}
          {card.from && card.to && <ArrowRight className="h-4 w-4 flex-shrink-0 text-ink-3" />}
          {card.to && <span className="h-2 w-2 flex-shrink-0 bg-ink" />}
          {card.to && <span className="min-w-0 truncate">{card.to}</span>}
        </p>
      )}
      {alert.kind === 'job' && card.amountNote && <p className="text-[13px] font-medium text-ink-2">{card.amountNote}</p>}
    </div>
  )
}

interface AlertBoxProps {
  readonly alert: ShownAlert
  /** En la lista de varios: más chica y con qué es */
  readonly compact: boolean
  /** Si son de varias compañías, la de cada uno */
  readonly showCompany: boolean
  readonly autoFocus: boolean
  /** Cuándo explota la marca de propina de un cliente que repites */
  readonly boomAfter: number
  readonly onOpen: () => void
  /** El historial de un cliente que repites */
  readonly onHistory: (upcomingId: string) => void
}

/** La tarjeta blanca de un aviso, con su «Ver trabajo» */
function AlertBox({ alert, compact, showCompany, autoFocus, boomAfter, onOpen, onHistory }: AlertBoxProps) {
  const theme = themeOf(alert.kind)
  const card = alert.card
  const repeat = repeatOf(alert)
  const repeatBanner = repeat && (
    <RepeatBanner
      repeat={repeat}
      compact={compact}
      boomAfter={boomAfter}
      onHistory={repeat.upcomingId ? () => onHistory(repeat.upcomingId ?? '') : null}
    />
  )
  // Lo que le dieron al pasajero los choferes de Larry's (el aviso no lleva nombres: se lee aquí)
  const rating = usePassengerRating('upcoming', upcomingIdOf(alert))
  const ratingLine = <PassengerRatingLine view={rating?.view} className="mt-3 rounded-2xl bg-ink/[0.04] px-3 py-2" />
  const button = `flex w-full items-center justify-center gap-2 rounded-2xl font-extrabold text-white shadow-lg outline-none transition-transform focus-visible:ring-4 active:scale-[0.98] touch-manipulation ${theme.button} ${theme.focus}`
  if (compact) {
    return (
      <div className="alert-in rounded-[22px] bg-white p-4 text-ink shadow-xl">
        <div className="flex items-start gap-3">
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
            <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-extrabold uppercase leading-5 tracking-wide ${theme.chip}`}>{kindLabelOf(alert.kind)}</span>
            {card?.number && <span className={`rounded-full px-2.5 py-0.5 font-mono text-[13px] font-bold leading-5 ${theme.chip}`}>#{card.number}</span>}
            {showCompany && card?.company && <span className="w-full truncate text-[13px] font-semibold text-ink-2">{card.company}</span>}
          </div>
          <CompactHeadline alert={alert} theme={theme} />
        </div>
        {repeatBanner}
        {ratingLine}
        <CompactDetails alert={alert} theme={theme} />
        <button type="button" onClick={onOpen} autoFocus={autoFocus} className={`mt-3 py-3 text-[16px] ${button}`}>
          {primaryLabelOf(alert.kind)}
        </button>
      </div>
    )
  }
  return (
    <div className="alert-in rounded-[28px] bg-white p-5 text-ink shadow-2xl">
      {(card?.number || alert.kind === 'test') && (
        <div className="mb-3 flex items-center gap-2">
          {alert.kind === 'test' && <span className="rounded-full bg-amber-100 px-2.5 py-1 text-[12px] font-extrabold uppercase tracking-wide text-amber-800">Prueba</span>}
          {card?.number && <span className={`rounded-full px-2.5 py-1 font-mono text-[13px] font-bold ${theme.chip}`}>#{card.number}</span>}
        </div>
      )}
      {repeatBanner}
      {ratingLine}
      <Details alert={alert} theme={theme} />
      <button type="button" onClick={onOpen} autoFocus={autoFocus} className={`mt-5 py-4 text-[18px] ${button}`}>
        {primaryLabelOf(alert.kind)}
      </button>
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

  /** «Cerrar»: todos los que se ven, con sus avisos del teléfono */
  const dismiss = () => {
    for (const alert of queue) void closeSystemAlert(alert.tag)
    setQueue([])
  }

  useEffect(() => {
    if (currentId === null) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.stopPropagation()
      for (const alert of queue) void closeSystemAlert(alert.tag)
      setQueue([])
    }
    globalThis.addEventListener('keydown', onKey, true)
    return () => globalThis.removeEventListener('keydown', onKey, true)
  }, [currentId, queue])

  if (!current) return null

  /**
   * «Ver trabajo»: ese trabajo abierto en la pantalla de su compañía (src/lib/job-focus.ts).
   * Los demás ya se vieron en la misma pantalla y siguen en Próximos: se
   * cierran también. Primero se quitan sus avisos del teléfono: al cambiar de
   * página se cortaría.
   */
  const open = (alert: ShownAlert) => {
    const seen = queue
    setQueue([])
    void Promise.all(seen.map(other => closeSystemAlert(other.tag))).then(() => {
      if (alert.kind !== 'test') openJobScreen(alert.url, jobNumberOf(alert))
    })
  }

  /**
   * «Ver sus viajes» de un cliente que repites: se cierra el pantallazo (y sus
   * avisos del teléfono) y sale su historial (ClientHistoryHost, en el layout)
   */
  const showHistory = (upcomingId: string) => {
    const seen = queue
    setQueue([])
    void Promise.all(seen.map(other => closeSystemAlert(other.tag))).then(() => openClientHistory({ kind: 'upcoming', id: upcomingId }))
  }

  const unmute = () => {
    unlockAlertSound()
    setNeedsTap(false)
  }

  // Varios a la vez: se ven todos, cada uno con su botón
  const many = queue.length > 1
  // El color de los nuevos si llegó alguno; si no, el del más reciente
  const lead = many ? queue.find(alert => alert.kind === 'job') ?? current : current
  const theme = themeOf(lead.kind)
  const { Icon } = theme
  // La compañía va arriba si es una sola; si son varias, en cada tarjeta
  const companies = [...new Set(queue.map(alert => alert.card?.company).filter((name): name is string => Boolean(name)))]
  const test = !many && current.kind === 'test'
  const subtitle = test ? 'Es una prueba: así llega cada trabajo' : companies.length === 1 ? companies[0] : null

  return (
    <div
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="job-alert-heading"
      data-job-alert-screen=""
      className={`keep-light fixed inset-0 z-[10010] overflow-y-auto ${theme.screen} text-white`}
    >
      <div className="mx-auto flex min-h-full w-full max-w-md flex-col px-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-[max(1rem,env(safe-area-inset-top))]">
        <div className="flex items-center gap-2">
          <span className="rounded-full bg-white/15 px-3 py-1 text-[12px] font-bold uppercase tracking-wider">Meditron</span>
          <button type="button" onClick={dismiss} aria-label="Cerrar" className="ml-auto rounded-full bg-white/15 p-2.5 text-white outline-none hover:bg-white/25 focus-visible:ring-2 focus-visible:ring-white touch-manipulation">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className={`flex flex-col items-center justify-center ${many ? 'pb-4 pt-1' : 'flex-1 py-2'}`}>
          <div className={`relative flex items-center justify-center ${many ? 'h-16 w-16' : 'h-32 w-32'}`}>
            <span className={`alert-pulse absolute inset-0 rounded-full ${theme.glow}`} />
            <span className={`alert-pulse alert-pulse-late absolute inset-0 rounded-full ${theme.glow}`} />
            <span className={`relative flex items-center justify-center rounded-full bg-white shadow-2xl ${many ? 'h-14 w-14' : 'h-28 w-28'}`}>
              <Icon className={`${many ? 'h-7 w-7' : 'h-14 w-14'} ${theme.accent} alert-shake`} />
            </span>
          </div>
          <h2 id="job-alert-heading" className={`text-center font-black leading-tight tracking-tight ${many ? 'mt-2 text-[26px]' : 'mt-5 text-[32px]'}`}>{many ? headingOfMany(queue) : headingOf(current)}</h2>
          {subtitle && <p className={`mt-1 text-center font-semibold text-white/90 ${many ? 'text-[15px]' : 'text-[16px]'}`}>{subtitle}</p>}
          {needsTap && !current.quiet && (
            <button type="button" onClick={unmute} className="mt-3 flex items-center gap-2 rounded-full bg-white px-4 py-2 text-[14px] font-bold text-ink shadow-lg outline-none focus-visible:ring-4 focus-visible:ring-white/50 touch-manipulation">
              <Volume2 className="h-4 w-4" /> Toca para oír el timbre
            </button>
          )}
        </div>

        <div className="space-y-3">
          {queue.map((alert, i) => (
            <AlertBox
              key={alert.id}
              alert={alert}
              compact={many}
              showCompany={companies.length > 1}
              autoFocus={i === 0}
              boomAfter={BOOM_AFTER_MS + i * BOOM_STAGGER_MS}
              onOpen={() => open(alert)}
              onHistory={showHistory}
            />
          ))}
        </div>

        {test ? (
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
