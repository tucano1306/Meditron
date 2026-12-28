'use client'

// Ruta del viaje de un trabajo, como el recibo de Uber: recogida (A) →
// paradas extra (las ST de la hoja del viaje, si vino de un correo) → destino
// (B), millas y tiempo, más las capturas del GPS con el recorrido.
// Las capturas se guardan al momento (no esperan al botón Guardar); la ruta
// escrita se guarda junto con el resto del trabajo.

import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react'
import { Route, ImagePlus, Loader2, ExternalLink, Clock, Navigation, CheckCircle2, Camera, ArrowRight, ArrowLeftRight, ChevronDown } from 'lucide-react'
import { formatMiles, formatTripMinutes } from '@/lib/display'
import { MAX_TRIP_PHOTOS, tripPhotoUrl, type TripPhotoInfo } from '@/lib/trip-photos'
import { compressImage } from '@/lib/image-client'
import { routeStopsOf, stopLabels, stopPlaces, type RouteStop } from '@/lib/route-stops'
import { PhotoViewer } from './ui/PhotoViewer'

export interface TripValues {
  from: string
  to: string
  miles: string
  minutes: string
  /** Vuelve a la recogida: las millas y el tiempo son de ida y vuelta */
  roundTrip: boolean
  /**
   * Ruta (A y B) a la que corresponden las millas y el tiempo. Si después
   * cambian la recogida o el destino, al guardar se vuelven a calcular para
   * no quedarse con las millas del viaje anterior.
   */
  numbersFor?: string
}

export interface TripFields {
  tripFrom?: string | null
  tripTo?: string | null
  tripMiles?: number | null
  tripMinutes?: number | null
  /** Las millas y el tiempo son de ida y vuelta */
  tripRoundTrip?: boolean | null
  tripPhotoCount?: number | null
}

export interface TripEntry extends TripFields {
  /** '' = trabajo que todavía no se guarda (no puede tener capturas) */
  id: string
}

/** Por Hora (TimeEntry) o Por Pago (PaymentEntry): cambia a qué API se habla */
export type TripKind = 'hourly' | 'payment'

function photosEndpoint(kind: TripKind, id: string): string {
  const safe = encodeURIComponent(id)
  return kind === 'payment' ? `/api/payment/jobs/${safe}/trip-photos` : `/api/entries/${safe}/trip-photos`
}

// ── Paradas extra (las ST de la hoja del viaje) ───────────────────────────────

function stopsEndpoint(kind: TripKind, id: string): string {
  const safe = encodeURIComponent(id)
  return kind === 'payment' ? `/api/payment/jobs/${safe}/trip-stops` : `/api/entries/${safe}/trip-stops`
}

// Vienen del correo y no cambian: se piden una vez por trabajo (si falla, otra vez la próxima)
const stopRequests = new Map<string, Promise<RouteStop[]>>()
const loadedStops = new Map<string, RouteStop[]>()
const NO_STOPS: readonly RouteStop[] = []

/** Las paradas extra y esperas del trabajo, en orden ([] si no vino de un correo o no se pudieron cargar) */
export function loadTripStops(kind: TripKind, id: string): Promise<RouteStop[]> {
  if (!id) return Promise.resolve([])
  const key = `${kind}:${id}`
  const pending = stopRequests.get(key)
  if (pending) return pending
  const request = (async () => {
    try {
      const res = await fetch(stopsEndpoint(kind, id))
      const data = await res.json().catch(() => null)
      if (!data?.success) throw new Error('stops')
      const stops = routeStopsOf(data.data?.stops)
      loadedStops.set(key, stops)
      return stops
    } catch {
      stopRequests.delete(key)
      return []
    }
  })()
  stopRequests.set(key, request)
  return request
}

/** Las paradas del trabajo para mostrar (llegan un momento después que el resto) */
function useTripStops(kind: TripKind, id: string): readonly RouteStop[] {
  const key = id ? `${kind}:${id}` : ''
  const [loaded, setLoaded] = useState<{ key: string; stops: readonly RouteStop[] }>({ key: '', stops: NO_STOPS })
  useEffect(() => {
    if (!id) return
    let alive = true
    void loadTripStops(kind, id).then(stops => {
      if (alive) setLoaded({ key: `${kind}:${id}`, stops })
    })
    return () => { alive = false }
  }, [kind, id])
  if (!key) return NO_STOPS
  return loaded.key === key ? loaded.stops : loadedStops.get(key) ?? NO_STOPS
}

/** Los lugares por donde pasa la ruta del trabajo (sin las esperas) */
async function stopPlacesOf(kind: TripKind, id: string): Promise<string[]> {
  return stopPlaces(await loadTripStops(kind, id))
}

/** Guarda parte de la ruta de un trabajo ya guardado (lo que no viene no se toca) */
async function saveTripFields(kind: TripKind, id: string, fields: Partial<ReturnType<typeof tripPayload>>): Promise<void> {
  const url = kind === 'payment' ? `/api/payment/jobs/${encodeURIComponent(id)}` : `/api/entries?id=${encodeURIComponent(id)}`
  const res = await fetch(url, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(fields),
  })
  const data = await res.json().catch(() => null)
  if (!data?.success) throw new Error(data?.error || 'No se pudo guardar la ruta')
}

/** Guarda solo las millas y el tiempo de un trabajo ya guardado */
function saveRouteNumbers(kind: TripKind, id: string, miles: number, minutes: number): Promise<void> {
  return saveTripFields(kind, id, { tripMiles: String(miles), tripMinutes: String(minutes) })
}

/** ¿Escribieron algo de la ruta en el formulario? */
export function hasTripValues(values: TripValues): boolean {
  return Boolean(values.from.trim() || values.to.trim() || values.miles.trim() || values.minutes.trim())
}

export function tripValuesOf(entry: TripFields): TripValues {
  const from = entry.tripFrom ?? ''
  const to = entry.tripTo ?? ''
  return {
    from,
    to,
    miles: entry.tripMiles == null ? '' : String(entry.tripMiles),
    minutes: entry.tripMinutes == null ? '' : String(entry.tripMinutes),
    roundTrip: entry.tripRoundTrip === true,
    numbersFor: routeKey(from, to),
  }
}

/**
 * Cambia entre solo ida e ida y vuelta. Las millas y el tiempo que ya había
 * eran del otro modo: se duplican (la vuelta igual que la ida) o se parten a
 * la mitad. La persona los corrige si la vuelta fue distinta.
 */
export function withRoundTrip(values: TripValues, roundTrip: boolean): TripValues {
  if (values.roundTrip === roundTrip) return values
  const factor = roundTrip ? 2 : 0.5
  const scale = (text: string, decimals: boolean) => {
    const n = Number(text.trim().replace(',', '.'))
    if (!text.trim() || !Number.isFinite(n)) return text
    return String(decimals ? Math.round(n * factor * 10) / 10 : Math.round(n * factor))
  }
  return { ...values, roundTrip, miles: scale(values.miles, true), minutes: scale(values.minutes, false) }
}

/** ¿El trabajo ya tiene algo de la ruta? (se muestra aunque la compañía ya no la pida) */
export function hasTripData(entry: TripFields): boolean {
  return Boolean(entry.tripFrom || entry.tripTo || entry.tripMiles != null || entry.tripMinutes != null || (entry.tripPhotoCount ?? 0) > 0)
}

/** Lo que se manda al guardar el trabajo ('' = borrarlo) */
export function tripPayload(values: TripValues) {
  return {
    tripFrom: values.from.trim() || null,
    tripTo: values.to.trim() || null,
    tripMiles: values.miles.trim() || null,
    tripMinutes: values.minutes.trim() || null,
    tripRoundTrip: values.roundTrip,
  }
}

// ── Cálculo automático de millas y tiempo ─────────────────────────────────────

/** Ruta calculada por la app (la más rápida en carro, sin tráfico) */
export interface RouteEstimate {
  miles: number
  minutes: number
  /** Lo que el mapa encontró para A y B */
  from: string
  to: string
  /** Lo que el mapa encontró para cada parada extra, en orden */
  stops?: string[]
  /** Suma la ida (A → B) y la vuelta (B → A) */
  roundTrip?: boolean
}

function routeKey(from: string, to: string): string {
  const clean = (text: string) => text.trim().toLowerCase().replaceAll(/\s+/g, ' ')
  return `${clean(from)}|${clean(to)}`
}

// Un mismo viaje se calcula una sola vez aunque se pida desde varios lados
// (al salir del campo y al guardar)
const routeRequests = new Map<string, Promise<RouteEstimate>>()

/** Millas y tiempo de A a B, pasando por las paradas extra en orden */
export function fetchTripRoute(from: string, to: string, stops: readonly string[] = []): Promise<RouteEstimate> {
  const key = [routeKey(from, to), ...stops.map(stop => routeKey(stop, ''))].join('>')
  const pending = routeRequests.get(key)
  if (pending) return pending
  const request = (async () => {
    let res: Response
    try {
      res = await fetch('/api/trip-route', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ from: from.trim(), to: to.trim(), ...(stops.length > 0 ? { stops: stops.map(stop => stop.trim()) } : {}) }),
      })
    } catch {
      throw new Error('Sin conexión: no se pudo calcular la ruta')
    }
    const data = await res.json().catch(() => null)
    if (!data?.success) throw new Error(data?.error || 'No se pudo calcular la ruta')
    return data.data as RouteEstimate
  })()
  routeRequests.set(key, request)
  request.catch(() => routeRequests.delete(key))
  return request
}

/**
 * Millas y tiempo del viaje: solo la ida (pasando por las paradas extra), o la
 * ida más la vuelta directa a la recogida (B → A)
 */
async function fetchTripEstimate(from: string, to: string, roundTrip: boolean, stops: readonly string[] = []): Promise<RouteEstimate> {
  if (!roundTrip) return fetchTripRoute(from, to, stops)
  const [there, back] = await Promise.all([fetchTripRoute(from, to, stops), fetchTripRoute(to, from)])
  return {
    miles: Math.round((there.miles + back.miles) * 10) / 10,
    minutes: there.minutes + back.minutes,
    from: there.from,
    to: there.to,
    ...(there.stops ? { stops: there.stops } : {}),
    roundTrip: true,
  }
}

/**
 * Hay A y B y faltan las millas y el tiempo, o los que hay son de otra ruta
 * (cambiaron la recogida o el destino): se pueden calcular
 */
export function needsRouteCalc(values: TripValues): boolean {
  if (!values.from.trim() || !values.to.trim()) return false
  if (!values.miles.trim() && !values.minutes.trim()) return true
  return values.numbersFor !== undefined && values.numbersFor !== routeKey(values.from, values.to)
}

/**
 * Al guardar: si hay A y B pero faltan millas y tiempo (o son de la ruta
 * anterior), los calcula, pasando por las paradas extra del trabajo si las
 * tiene (`job`). Si el servicio de mapas tarda más de 10 s o falla, devuelve
 * los valores tal cual (luego se pueden calcular desde la sección Viaje).
 */
export async function withRouteEstimate(values: TripValues, job?: { kind: TripKind; id: string }): Promise<TripValues> {
  if (!needsRouteCalc(values)) return values
  try {
    const timeout = new Promise<never>((_, reject) => setTimeout(() => reject(new Error('timeout')), 10_000))
    const estimate = (async () => fetchTripEstimate(values.from, values.to, values.roundTrip, job ? await stopPlacesOf(job.kind, job.id) : []))()
    const route = await Promise.race([estimate, timeout])
    return { ...values, miles: String(route.miles), minutes: String(route.minutes), numbersFor: routeKey(values.from, values.to) }
  } catch {
    return values
  }
}

// ── Lectura de la captura del GPS ─────────────────────────────────────────────

/** Lo que la app leyó en la captura (null = no se ve) */
export interface TripReading {
  from: string | null
  to: string | null
  minutes: number | null
  miles: number | null
}

async function readTripPhoto(photoId: string): Promise<TripReading> {
  let res: Response
  try {
    res = await fetch(`${tripPhotoUrl(photoId)}/read`, { method: 'POST' })
  } catch {
    throw new Error('Sin conexión: no se pudo leer la captura')
  }
  const data = await res.json().catch(() => null)
  if (!data?.success) throw new Error(data?.error || 'No se pudo leer la captura')
  return data.data as TripReading
}

/** Lo leído en las capturas: un tramo (una captura) o la ida y la vuelta ya sumadas */
export interface TripRead {
  reading: TripReading
  /** 2 = se sumaron la captura de la ida y la del regreso */
  legs: 1 | 2
  /** La persona eligió la captura: cambia también la recogida y el destino */
  replacePlaces: boolean
}

/** "347 Don Shula Dr, Miami Gardens" y "347 Don Shula Dr, Miami Gardens, FL" son el mismo lugar (el GPS corta el texto) */
function samePlace(a: string | null, b: string | null): boolean {
  const clean = (text: string | null) => (text ?? '').toLowerCase().replaceAll(/[^a-z0-9]+/g, ' ').trim()
  const x = clean(a)
  const y = clean(b)
  if (x.length < 4 || y.length < 4) return false
  return x.startsWith(y) || y.startsWith(x)
}

/**
 * Ida y vuelta con varias capturas: la primera que se subió es la ida y, si
 * otra va al revés (de B a A), es la vuelta y se suman. Sin la del regreso
 * queda solo la ida (legs 1).
 */
function combineLegs(legs: readonly TripReading[]): { reading: TripReading; legs: 1 | 2 } {
  const [there, ...rest] = legs
  const back = rest.find(leg => samePlace(leg.from, there.to) && samePlace(leg.to, there.from))
  if (!back) return { reading: there, legs: 1 }
  const sum = (a: number | null, b: number | null) => (a == null || b == null ? null : Math.round((a + b) * 10) / 10)
  return { reading: { from: there.from, to: there.to, minutes: sum(there.minutes, back.minutes), miles: sum(there.miles, back.miles) }, legs: 2 }
}

interface ReadOutcome {
  values: TripValues
  /** Las millas no se veían en la captura: las calculó la app */
  milesCalculated: boolean
  calcError: string | null
  /** Se sumaron la ida y la vuelta de dos capturas */
  legs: 1 | 2
}

/**
 * Pone en la ruta lo leído en la captura. El tiempo y las millas de la captura
 * ganan (son los del GPS); en un viaje de ida y vuelta con una sola captura la
 * vuelta se cuenta igual que la ida. La recogida y el destino se cambian si
 * `replacePlaces` (la persona eligió esa captura) o si estaban vacíos. Si
 * faltan las millas o el tiempo y están A y B, los calcula la app.
 */
async function valuesWithReading(current: TripValues, read: TripRead, stops: readonly string[] = []): Promise<ReadOutcome> {
  const { reading, legs, replacePlaces } = read
  const pick = (now: string, found: string | null) => (found && (replacePlaces || !now.trim()) ? found : now)
  const from = pick(current.from, reading.from)
  const to = pick(current.to, reading.to)
  // Si cambió la ruta, las millas y el tiempo de antes ya no sirven
  const sameRoute = routeKey(from, to) === routeKey(current.from, current.to)
  // Ida y vuelta con solo la captura de la ida: la vuelta igual que la ida
  const factor = current.roundTrip && legs === 1 ? 2 : 1
  const readMiles = reading.miles == null ? null : Math.round(reading.miles * factor * 10) / 10
  const readMinutes = reading.minutes == null ? null : reading.minutes * factor
  let miles = readMiles == null ? (sameRoute ? current.miles : '') : String(readMiles)
  let minutes = readMinutes == null ? (sameRoute ? current.minutes : '') : String(readMinutes)
  let milesCalculated = false
  let calcError: string | null = null
  if (from.trim().length >= 3 && to.trim().length >= 3 && (!miles.trim() || !minutes.trim())) {
    try {
      const estimate = await fetchTripEstimate(from, to, current.roundTrip, stops)
      if (!miles.trim()) {
        miles = String(estimate.miles)
        milesCalculated = true
      }
      if (!minutes.trim()) minutes = String(estimate.minutes)
    } catch (e) {
      calcError = e instanceof Error ? e.message : 'No se pudieron calcular las millas'
    }
  }
  return { values: { ...current, from, to, miles, minutes, numbersFor: routeKey(from, to) }, milesCalculated, calcError, legs }
}

/** Ruta en las tarjetas: "12.4 mi · 28 min" (y "ida y vuelta") y un ícono si tiene captura del GPS */
export function TripBadge({ trip, className }: { readonly trip: TripFields; readonly className: string }) {
  const parts = [
    trip.tripMiles == null ? null : formatMiles(trip.tripMiles),
    trip.tripMinutes == null ? null : formatTripMinutes(trip.tripMinutes),
  ].filter(Boolean)
  if (parts.length > 0 && trip.tripRoundTrip) parts.push('ida y vuelta')
  const photos = trip.tripPhotoCount ?? 0
  if (parts.length === 0 && photos === 0 && !trip.tripFrom && !trip.tripTo) return null
  return (
    <span className={`inline-flex items-center gap-1 ${className}`}>
      <Route className="h-2.5 w-2.5" />
      {parts.length > 0 ? parts.join(' · ') : 'Ruta'}
      {photos > 0 && <Camera className="ml-0.5 h-2.5 w-2.5" aria-label="Con captura del GPS" />}
    </span>
  )
}

type CalcStatus =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'done'; estimate: RouteEstimate }
  | { kind: 'error'; message: string }
  /** Se llenó con la captura del GPS (o las dos: ida y vuelta) */
  | { kind: 'read'; milesCalculated: boolean; calcError: string | null; legs: 1 | 2; roundTrip: boolean }
  /** Se cambió entre solo ida e ida y vuelta con millas o tiempo ya puestos */
  | { kind: 'switched'; roundTrip: boolean }

/** Los avisos de cálculo o de captura ya no valen cuando la persona cambia los números a mano */
function afterManualEdit(status: CalcStatus): CalcStatus {
  return status.kind === 'loading' || status.kind === 'error' ? status : { kind: 'idle' }
}

function CalcStatusLine({ status, editing }: { readonly status: CalcStatus; readonly editing: boolean }) {
  if (status.kind === 'switched') {
    return (
      <div className="text-[11px] text-gray-500">
        {status.roundTrip
          ? 'Se duplicaron las millas y el tiempo para contar la vuelta. Corrígelos si la vuelta fue distinta.'
          : 'Se dejaron solo las millas y el tiempo de la ida (la mitad).'}
      </div>
    )
  }
  if (status.kind === 'read') {
    const both = status.legs === 2
    return (
      <div className="space-y-0.5 text-[11px] text-gray-500">
        <div className="flex items-center gap-1 font-semibold text-emerald-700">
          <CheckCircle2 className="h-3 w-3" /> {both ? 'Ida y vuelta sumadas de las 2 capturas del GPS' : 'Datos tomados de la captura del GPS'}
        </div>
        {status.roundTrip && !both && <div>No hay captura del regreso: la vuelta se contó igual que la ida.</div>}
        {status.milesCalculated && <div>{both ? 'Las millas no se ven en las capturas' : 'Las millas no se ven en la captura'}: las calculó la app.</div>}
        {status.calcError && <div className="text-red-600">{status.calcError}</div>}
        <div className="text-gray-400">{editing ? 'Revísalos y corrígelos aquí si hace falta.' : 'Revísalos; toca Editar si hay que corregir algo.'}</div>
      </div>
    )
  }
  if (status.kind === 'loading') {
    return (
      <div className="flex items-center gap-1.5 text-[11px] text-gray-500">
        <Loader2 className="h-3 w-3 animate-spin" /> Calculando la ruta...
      </div>
    )
  }
  if (status.kind === 'error') return <div className="text-[11px] text-red-600">{status.message}</div>
  if (status.kind === 'done') {
    const { estimate } = status
    return (
      <div className="space-y-0.5 text-[11px] text-gray-500">
        <div className="flex items-center gap-1 font-semibold text-emerald-700">
          <CheckCircle2 className="h-3 w-3" />
          {formatMiles(estimate.miles)} · {formatTripMinutes(estimate.minutes)} {estimate.roundTrip ? 'ida y vuelta ' : ''}por la ruta más rápida (sin tráfico)
        </div>
        <div className="break-words" translate="no">A: {estimate.from}</div>
        {estimate.stops?.map((stop, i) => (
          <div key={`${i}:${stop}`} className="break-words">{estimate.stops?.length === 1 ? 'Parada extra' : `Parada ${i + 1}`}: {stop}</div>
        ))}
        <div className="break-words" translate="no">B: {estimate.to}</div>
        <div className="text-gray-400">
          {editing ? 'Si tu GPS marcó otra cosa, corrígelo aquí.' : 'Si tu GPS marcó otra cosa, toca Editar para corregirlo.'}
        </div>
      </div>
    )
  }
  return null
}

// ── Paradas extra en la pantalla ──────────────────────────────────────────────

/** Las paradas extra en la ruta del trabajo (al verlo): entre la recogida y el destino */
function StopItems({ stops }: { readonly stops: readonly RouteStop[] }) {
  const labels = stopLabels(stops)
  return (
    <>
      {stops.map((stop, i) => (
        <li key={`${i}:${stop.place}`} className="relative flex gap-3" data-trip-stop={stop.kind}>
          <span aria-hidden className={`mt-1 h-[11px] w-[11px] flex-shrink-0 rounded-full bg-white ${stop.kind === 'wait' ? 'border-2 border-dashed border-amber-500' : 'border-[3px] border-amber-500'}`} />
          <div className="min-w-0">
            <div className="text-[10px] uppercase tracking-wide text-amber-700">{labels[i]}</div>
            <div className={`text-sm break-words ${stop.kind === 'wait' ? 'text-gray-600' : 'font-semibold text-gray-900'}`}>{stop.place}</div>
          </div>
        </li>
      ))}
    </>
  )
}

/** Las paradas extra entre la recogida y el destino del formulario: no se escriben, vienen de la hoja del viaje */
function StopsNote({ stops }: { readonly stops: readonly RouteStop[] }) {
  if (stops.length === 0) return null
  const labels = stopLabels(stops)
  const places = stops.some(stop => stop.kind === 'stop')
  return (
    <div className="rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-2" data-trip-stops>
      <ol className="space-y-1">
        {stops.map((stop, i) => (
          <li key={`${i}:${stop.place}`} className="text-[12px] leading-snug text-gray-900 break-words">
            <span className="mr-1.5 text-[10px] font-bold uppercase tracking-wide text-amber-700">{labels[i]}</span>
            <span className={stop.kind === 'wait' ? 'text-gray-600' : 'font-semibold'}>{stop.place}</span>
          </li>
        ))}
      </ol>
      <p className="mt-1 text-[10px] text-amber-800">{places ? 'De la hoja del viaje: las millas y el tiempo pasan por aquí.' : 'De la hoja del viaje.'}</p>
    </div>
  )
}

// ── Tarjetas que se pliegan (trabajo en curso) ────────────────────────────────

/** Si la tarjeta está abierta, y cómo abrirla o cerrarla */
export interface Fold {
  readonly open: boolean
  readonly toggle: () => void
}

/**
 * Abierta o cerrada, como la dejaste la última vez en este teléfono. Empieza
 * cerrada: en el trabajo en curso ocupan mucho y casi siempre se llenan después.
 */
function useFold(key: string): Fold {
  const storageKey = `meditron:fold:${key}`
  const [open, setOpen] = useState(() => {
    try {
      return localStorage.getItem(storageKey) === '1'
    } catch {
      return false
    }
  })
  const toggle = () => {
    const next = !open
    setOpen(next)
    try { localStorage.setItem(storageKey, next ? '1' : '0') } catch { /* igual se abre o se cierra */ }
  }
  return { open, toggle }
}

/** Encabezado que abre y cierra la tarjeta; cerrada, dice en corto lo que tiene */
function FoldHeader({ icon, title, summary, alert = false, open, controls, onToggle }: {
  readonly icon: React.ReactNode
  readonly title: string
  readonly summary: string
  /** Lo corto es un error */
  readonly alert?: boolean
  readonly open: boolean
  readonly controls: string
  readonly onToggle: () => void
}) {
  return (
    <button type="button" onClick={onToggle} aria-expanded={open} aria-controls={controls} className="flex w-full items-center gap-2 text-left touch-manipulation">
      <span className="flex flex-shrink-0 items-center gap-2 text-[13px] text-ink-2">{icon}{title}</span>
      <span className={`min-w-0 flex-1 truncate text-right text-[12px] ${alert ? 'font-semibold text-red-600' : 'text-ink-3'}`}>{summary}</span>
      <span className="flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-full bg-ink/[0.05] text-ink-2">
        <ChevronDown className={`h-4 w-4 transition-transform duration-200 ${open ? 'rotate-180' : ''}`} />
        <span className="sr-only">{open ? 'Esconder' : 'Mostrar'}</span>
      </span>
    </button>
  )
}

// ── Capturas ──────────────────────────────────────────────────────────────────

interface TripPhotosProps {
  readonly endpoint: string
  readonly onChanged: (message: string) => void
  /** Cuántas capturas tiene el trabajo (al cargar, subir o borrar) */
  readonly onCount?: (count: number) => void
  /** Tarjeta propia (en el trabajo en curso) en vez de una parte de la sección Viaje */
  readonly framed?: boolean
  /** Pone en el viaje lo leído en las capturas. Sin esto no se leen. */
  readonly onRead?: (read: TripRead) => Promise<void>
  /** Viaje de ida y vuelta: se leen todas las capturas y se suman la ida y el regreso */
  readonly roundTrip?: boolean
  /** Se pliega (solo en el trabajo en curso; en el detalle del trabajo va dentro de Viaje) */
  readonly folded?: Fold
}

function TripPhotos({ endpoint, onChanged, onCount, framed = false, onRead, roundTrip = false, folded }: TripPhotosProps) {
  const [photos, setPhotos] = useState<TripPhotoInfo[] | null>(null)
  const [uploading, setUploading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [viewing, setViewing] = useState<number | null>(null)
  // La app puede leer las capturas (hay clave de Claude en el servidor)
  const [canRead, setCanRead] = useState(false)
  const [reading, setReading] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  // Cada captura se lee una sola vez (al sumar la ida y la vuelta se vuelven a usar)
  const readings = useRef(new Map<string, Promise<TripReading>>())
  // Sin volver a cargar la lista cuando cambia quien escucha la cuenta
  const countRef = useRef(onCount)
  useEffect(() => { countRef.current = onCount })

  useEffect(() => {
    let cancelled = false
    fetch(endpoint)
      .then(res => res.json())
      .then(data => {
        if (cancelled) return
        const list: TripPhotoInfo[] = data.success ? data.data : []
        setPhotos(list)
        setCanRead(data.canRead === true)
        countRef.current?.(list.length)
      })
      .catch(() => { if (!cancelled) { setPhotos([]); setError('No se pudieron cargar las capturas') } })
    return () => { cancelled = true }
  }, [endpoint])

  const readable = canRead && onRead !== undefined

  const readCached = (photoId: string): Promise<TripReading> => {
    const known = readings.current.get(photoId)
    if (known) return known
    const request = readTripPhoto(photoId)
    readings.current.set(photoId, request)
    request.catch(() => readings.current.delete(photoId))
    return request
  }

  /**
   * Lee la captura y llena el viaje. En un viaje de ida y vuelta con varias
   * capturas las lee todas para sumar la ida y la del regreso.
   */
  const readPhoto = async (photo: TripPhotoInfo, replacePlaces: boolean, all: readonly TripPhotoInfo[]) => {
    if (!onRead) return
    setReading(true)
    setError(null)
    try {
      if (roundTrip && all.length >= 2) {
        const results = await Promise.allSettled(all.map(p => readCached(p.id)))
        const legs = results.flatMap(result => (result.status === 'fulfilled' ? [result.value] : []))
        const failed = results.find(result => result.status === 'rejected')
        if (legs.length === 0) throw failed?.reason ?? new Error('No se pudo leer la captura')
        await onRead({ ...combineLegs(legs), replacePlaces })
      } else {
        await onRead({ reading: await readCached(photo.id), legs: 1, replacePlaces })
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo leer la captura')
    } finally {
      setReading(false)
    }
  }

  const upload = async (file: File) => {
    setUploading(true)
    setError(null)
    try {
      if (!file.type.startsWith('image/')) throw new Error('Elige una imagen (captura de pantalla)')
      const { blob, width, height } = await compressImage(file)
      const form = new FormData()
      form.append('file', blob, 'ruta.jpg')
      form.append('width', String(width))
      form.append('height', String(height))
      const res = await fetch(endpoint, { method: 'POST', body: form })
      const data = await res.json().catch(() => null)
      if (!data?.success) throw new Error(data?.error || 'No se pudo subir la captura')
      const added = data.data as TripPhotoInfo
      const next = [...(photos ?? []), added]
      setPhotos(next)
      onCount?.(next.length)
      onChanged('Captura del GPS guardada')
      // La primera captura del trabajo se lee sola y llena lo que falte del viaje.
      // En ida y vuelta también la segunda (el regreso): se suman las dos. Las
      // demás solo si la persona lo pide.
      if (readable && (next.length === 1 || (roundTrip && next.length === 2))) void readPhoto(added, false, next)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo subir la captura')
    } finally {
      setUploading(false)
    }
  }

  const remove = async (photo: TripPhotoInfo): Promise<boolean> => {
    setError(null)
    try {
      const res = await fetch(tripPhotoUrl(photo.id), { method: 'DELETE' })
      const data = await res.json().catch(() => null)
      if (!data?.success) throw new Error(data?.error || 'No se pudo borrar la captura')
      const next = (photos ?? []).filter(p => p.id !== photo.id)
      setPhotos(next)
      onCount?.(next.length)
      onChanged('Captura del GPS borrada')
      return true
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo borrar la captura')
      return false
    }
  }

  const list = photos ?? []
  const canAdd = photos !== null && list.length < MAX_TRIP_PHOTOS
  const shown = !folded || folded.open
  const contentId = `trip-photos-${endpoint.replaceAll(/[^a-z0-9]/gi, '-')}`
  // Abierta, la cuenta (como siempre); cerrada, en corto lo que tiene o lo que está pasando
  let summary = `${list.length}/${MAX_TRIP_PHOTOS}`
  const closedError = Boolean(folded && !folded.open && error && !uploading && !reading)
  if (folded && !folded.open) {
    if (photos === null) summary = 'Cargando…'
    else if (uploading) summary = 'Subiendo…'
    else if (reading) summary = 'Leyendo…'
    else if (error) summary = error
    else summary = list.length === 0 ? `Sin capturas · 0/${MAX_TRIP_PHOTOS}` : `${list.length === 1 ? '1 captura' : `${list.length} capturas`} · ${list.length}/${MAX_TRIP_PHOTOS}`
  }

  return (
    <div className={framed ? 'rounded-xl border border-ink/[0.09] bg-white p-3' : 'border-t border-gray-100 px-3 py-2.5'}>
      {folded ? (
        <FoldHeader icon={<Camera className="h-3.5 w-3.5" />} title="Captura del GPS" summary={summary} alert={closedError} open={folded.open} controls={contentId} onToggle={folded.toggle} />
      ) : (
        <div className="mb-2 flex items-center justify-between">
          {framed ? (
            <span className="flex items-center gap-2 text-[13px] text-ink-2"><Camera className="h-3.5 w-3.5" />Captura del GPS</span>
          ) : (
            <span className="text-[10px] uppercase tracking-wide text-gray-400">Captura del GPS</span>
          )}
          <span className="text-[10px] text-gray-400">{list.length}/{MAX_TRIP_PHOTOS}</span>
        </div>
      )}
      {/* Cerrada sigue ahí (lo que se está subiendo o leyendo termina igual) */}
      <div id={folded ? contentId : undefined} hidden={!shown} className={folded ? 'mt-2.5' : undefined}>
      <div className="flex flex-wrap gap-2">
        {photos === null && (
          <div className="flex h-28 w-20 items-center justify-center rounded-lg border border-gray-200 bg-white">
            <Loader2 className="h-4 w-4 animate-spin text-gray-400" />
          </div>
        )}
        {list.map((photo, i) => (
          <button
            key={photo.id}
            type="button"
            onClick={() => setViewing(i)}
            aria-label={`Ver captura ${i + 1}`}
            className="h-28 w-20 overflow-hidden rounded-lg border border-black bg-white shadow-sm touch-manipulation active:scale-95"
          >
            {/* eslint-disable-next-line @next/next/no-img-element -- la imagen sale de la API con sesión */}
            <img src={tripPhotoUrl(photo.id)} alt={`Captura del GPS ${i + 1}`} loading="lazy" className="h-full w-full object-cover object-top" />
          </button>
        ))}
        {canAdd && (
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            disabled={uploading}
            className="flex h-28 w-20 flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-gray-400 bg-white text-gray-600 hover:bg-gray-50 touch-manipulation disabled:opacity-60"
          >
            {uploading ? <Loader2 className="h-5 w-5 animate-spin" /> : <ImagePlus className="h-5 w-5" />}
            <span className="px-1 text-center text-[10px] font-semibold leading-tight">{uploading ? 'Subiendo...' : 'Agregar captura'}</span>
          </button>
        )}
      </div>
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={e => {
          const file = e.target.files?.[0]
          e.target.value = ''
          if (file) void upload(file)
        }}
      />
      {list.length === 0 && photos !== null && !uploading && (
        <p className="mt-2 text-[11px] text-gray-400">
          {readable
            ? roundTrip
              ? 'Sube la captura del GPS de la ida y la del regreso: la app las lee y suma las millas y el tiempo.'
              : 'Sube la captura de pantalla del GPS con la ruta: la app lee la recogida, el destino y el tiempo y llena el viaje.'
            : 'Sube la captura de pantalla del GPS con la ruta, las millas y el tiempo. Se guarda al instante.'}
        </p>
      )}
      {reading && (
        <p className="mt-2 flex items-center gap-1.5 text-[11px] text-gray-500">
          <Loader2 className="h-3 w-3 animate-spin" /> {roundTrip && list.length >= 2 ? 'Leyendo las capturas...' : 'Leyendo la captura...'}
        </p>
      )}
      {readable && list.length > 0 && !reading && (
        <p className="mt-2 text-[11px] text-gray-400">
          {roundTrip && list.length === 1
            ? 'Sube también la captura del regreso: la app suma la ida y la vuelta.'
            : 'Para llenar el viaje con una captura, ábrela y toca «Llenar el viaje».'}
        </p>
      )}
      {error && <p className="mt-2 text-xs text-red-600">{error}</p>}
      </div>
      {viewing !== null && list[viewing] && (
        <PhotoViewer
          photos={list}
          srcOf={photo => tripPhotoUrl(photo.id)}
          index={viewing}
          onIndexChange={setViewing}
          onClose={() => setViewing(null)}
          onDelete={remove}
          onUse={readable && !reading ? photo => { setViewing(null); void readPhoto(photo, true, list) } : undefined}
          useLabel={roundTrip && list.length >= 2 ? 'Llenar el viaje con la ida y la vuelta' : undefined}
        />
      )}
    </div>
  )
}

const ignoreMessage = () => {}

/** Guarda la ruta del trabajo en curso (Por Hora: /api/timer, Por Pago: /api/payment) */
async function saveActiveTrip(kind: TripKind, values: TripValues): Promise<void> {
  const res = await fetch(kind === 'payment' ? '/api/payment' : '/api/timer', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(tripPayload(values)),
  })
  const data = await res.json().catch(() => null)
  if (!data?.success) throw new Error(data?.error || 'No se pudo guardar la ruta')
}

const samePayload = (a: TripValues, b: TripValues) => JSON.stringify(tripPayload(a)) === JSON.stringify(tripPayload(b))

/** Solo ida (A → B) o ida y vuelta (A → B → A) */
function RoundTripChoice({ value, onChange }: { readonly value: boolean; readonly onChange: (roundTrip: boolean) => void }) {
  const option = (selected: boolean) => `inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl border px-2 py-2 text-[12px] font-semibold touch-manipulation ${
    selected ? 'border-brand bg-brand-gradient text-white' : 'border-ink/[0.16] bg-white text-ink hover:bg-ink/[0.04]'
  }`
  return (
    <div className="flex gap-2" role="radiogroup" aria-label="Tipo de viaje">
      <button type="button" role="radio" aria-checked={!value} onClick={() => onChange(false)} className={option(!value)}>
        <ArrowRight className="h-3.5 w-3.5" /> Solo ida
      </button>
      <button type="button" role="radio" aria-checked={value} onClick={() => onChange(true)} className={option(value)}>
        <ArrowLeftRight className="h-3.5 w-3.5" /> Ida y vuelta
      </button>
    </div>
  )
}

/**
 * Viaje del trabajo en curso, en dos tarjetas:
 * - Ruta: recogida (A) → destino (B), y las millas y el tiempo se calculan
 *   solos. Cada dato se guarda al salir del campo (no hay botón Guardar) y
 *   queda en el trabajo al terminarlo.
 * - Capturas del GPS: se suben mientras trabajas (la ruta suele verse en el
 *   GPS antes de terminar). La app puede leerlas y llenar la ruta.
 */
export function ActiveTrip({ kind, entryId, initial, onPhotoCount }: {
  readonly kind: TripKind
  readonly entryId: string
  /** Lo que ya tiene guardado el trabajo en curso */
  readonly initial: TripFields
  /** Cuántas capturas tiene el trabajo */
  readonly onPhotoCount?: (count: number) => void
}) {
  const [values, setValues] = useState<TripValues>(() => tripValuesOf(initial))
  const [status, setStatus] = useState<CalcStatus>({ kind: 'idle' })
  const [saveError, setSaveError] = useState<string | null>(null)
  // Las paradas extra de la hoja del viaje (si vino de un correo): la ruta pasa por ellas
  const stops = useTripStops(kind, entryId)
  // Las dos tarjetas se pliegan: ocupan mucho mientras trabajas
  const tripFold = useFold(`trip:${kind}`)
  const photosFold = useFold(`trip-photos:${kind}`)
  // Lo último guardado (solo se manda si algo cambió) y los valores al día para los cálculos
  const saved = useRef<TripValues>(tripValuesOf(initial))
  const latest = useRef(values)
  useEffect(() => { latest.current = values })
  // Ruta que ya se intentó calcular sola (no se repite al salir otra vez del campo)
  const lastTried = useRef(initial.tripFrom && initial.tripTo ? routeKey(initial.tripFrom, initial.tripTo) : '')
  const requestId = useRef(0)
  // Al terminar el trabajo esta tarjeta se va: un cálculo pendiente ya no guarda nada
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => { alive.current = false }
  }, [])

  const set = (patch: Partial<TripValues>) => setValues(current => ({ ...current, ...patch }))

  const persist = async (next: TripValues): Promise<boolean> => {
    if (!alive.current) return false
    if (samePayload(next, saved.current)) return true
    try {
      await saveActiveTrip(kind, next)
      saved.current = next
      if (alive.current) setSaveError(null)
      return true
    } catch (e) {
      if (alive.current) setSaveError(e instanceof Error ? e.message : 'No se pudo guardar la ruta')
      return false
    }
  }

  const calculate = async (a: string, b: string) => {
    const id = ++requestId.current
    lastTried.current = routeKey(a, b)
    setStatus({ kind: 'loading' })
    try {
      const estimate = await fetchTripEstimate(a, b, latest.current.roundTrip, await stopPlacesOf(kind, entryId))
      if (id !== requestId.current || !alive.current) return
      setStatus({ kind: 'done', estimate })
      // Solo si la persona no cambió las direcciones mientras tanto
      const current = latest.current
      if (routeKey(current.from, current.to) !== routeKey(a, b)) return
      const next = { ...current, miles: String(estimate.miles), minutes: String(estimate.minutes), numbersFor: routeKey(a, b) }
      setValues(next)
      await persist(next)
    } catch (e) {
      if (id !== requestId.current || !alive.current) return
      setStatus({ kind: 'error', message: e instanceof Error ? e.message : 'No se pudo calcular la ruta' })
    }
  }

  const bothPlaces = values.from.trim().length >= 3 && values.to.trim().length >= 3

  /** Al salir de la recogida o el destino: guarda y, si ya están A y B, calcula */
  const commitPlaces = async () => {
    let current = latest.current
    const a = current.from.trim()
    const b = current.to.trim()
    // Cambió la ruta: las millas de la anterior ya no sirven (si se termina el
    // trabajo antes de que llegue el cálculo, queda sin millas, no con las viejas)
    const staleNumbers = a.length >= 3 && b.length >= 3 && Boolean(current.miles.trim() || current.minutes.trim())
      && current.numbersFor !== undefined && current.numbersFor !== routeKey(a, b)
    if (staleNumbers) {
      current = { ...current, miles: '', minutes: '', numbersFor: undefined }
      setValues(current)
    }
    if (!(await persist(current))) return
    if (a.length < 3 || b.length < 3 || !needsRouteCalc(current) || routeKey(a, b) === lastTried.current) return
    void calculate(a, b)
  }

  /** Lo leído en las capturas del GPS: se pone en la ruta y se guarda */
  const applyReading = async (read: TripRead) => {
    if (!alive.current) return
    // Un cálculo que estaba en camino ya no pisa lo de la captura
    const id = ++requestId.current
    const outcome = await valuesWithReading(latest.current, read, await stopPlacesOf(kind, entryId))
    if (id !== requestId.current || !alive.current) return
    lastTried.current = routeKey(outcome.values.from, outcome.values.to)
    setValues(outcome.values)
    setStatus({ kind: 'read', milesCalculated: outcome.milesCalculated, calcError: outcome.calcError, legs: outcome.legs, roundTrip: outcome.values.roundTrip })
    await persist(outcome.values)
  }

  /** Solo ida ⇄ ida y vuelta: ajusta las millas y el tiempo que había y lo guarda */
  const chooseRoundTrip = async (roundTrip: boolean) => {
    const current = latest.current
    if (current.roundTrip === roundTrip) return
    // Un cálculo en camino era del otro modo
    ++requestId.current
    const next = withRoundTrip(current, roundTrip)
    const hadNumbers = Boolean(current.miles.trim() || current.minutes.trim())
    setValues(next)
    setStatus(hadNumbers ? { kind: 'switched', roundTrip } : { kind: 'idle' })
    if (!(await persist(next))) return
    // Todavía sin millas: se calculan ya con el nuevo modo
    if (!hadNumbers && next.from.trim().length >= 3 && next.to.trim().length >= 3) void calculate(next.from.trim(), next.to.trim())
  }

  const blurOnEnter = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter') return
    e.preventDefault()
    e.currentTarget.blur()
  }

  const input = 'mt-1 w-full rounded-lg border border-ink/[0.16] bg-white px-2.5 py-2 text-ink placeholder:text-ink-4 focus:border-brand focus:outline-none'
  const label = 'text-[11px] text-ink-2'
  const minutesNumber = Number(values.minutes)
  const minutesHint = values.minutes.trim() && Number.isInteger(minutesNumber) && minutesNumber >= 60 ? formatTripMinutes(minutesNumber) : null
  // Cerrada: las millas, el tiempo y a dónde (o qué está pasando)
  const numbers = [
    values.miles.trim() ? `${values.miles.trim()} mi` : '',
    values.minutes.trim() && Number.isFinite(minutesNumber) ? formatTripMinutes(minutesNumber) : '',
  ]
  const stopCount = stopPlaces(stops).length
  const stopsText = stopCount === 0 ? '' : stopCount === 1 ? '1 parada extra' : `${stopCount} paradas extra`
  let tripSummary = [...numbers, stopsText, values.to.trim() || values.from.trim()].filter(Boolean).join(' · ') || 'Sin llenar'
  if (status.kind === 'loading') tripSummary = 'Calculando la ruta…'
  if (saveError) tripSummary = saveError

  return (
    <>
    <div className="rounded-xl border border-ink/[0.09] bg-white p-3">
      <FoldHeader icon={<Route className="h-3.5 w-3.5" />} title="Viaje" summary={tripFold.open ? '' : tripSummary} alert={!tripFold.open && Boolean(saveError)} open={tripFold.open} controls={`active-trip-fields-${kind}`} onToggle={tripFold.toggle} />
      {/* Cerrada sigue ahí: lo que se está calculando o guardando termina igual */}
      <div id={`active-trip-fields-${kind}`} hidden={!tripFold.open} className="mt-2 space-y-2">
      <div>
        <label htmlFor="active-trip-from" className={label}>Recogida (A)</label>
        <input id="active-trip-from" type="text" value={values.from} maxLength={200} onChange={e => set({ from: e.target.value })} onBlur={() => void commitPlaces()} onKeyDown={blurOnEnter} enterKeyHint="next" placeholder="Ej: 1234 NW 7th St, Miami" autoComplete="off" className={input} style={{ fontSize: '16px' }} />
      </div>
      <StopsNote stops={stops} />
      <div>
        <label htmlFor="active-trip-to" className={label}>Destino (B)</label>
        <input id="active-trip-to" type="text" value={values.to} maxLength={200} onChange={e => set({ to: e.target.value })} onBlur={() => void commitPlaces()} onKeyDown={blurOnEnter} enterKeyHint="done" placeholder="Ej: Miami International Airport" autoComplete="off" className={input} style={{ fontSize: '16px' }} />
      </div>
      <RoundTripChoice value={values.roundTrip} onChange={roundTrip => void chooseRoundTrip(roundTrip)} />
      <div className="grid grid-cols-2 gap-2">
        <div>
          <label htmlFor="active-trip-miles" className={label}>{values.roundTrip ? 'Distancia total (millas)' : 'Distancia (millas)'}</label>
          <input id="active-trip-miles" type="text" inputMode="decimal" value={values.miles} onChange={e => { set({ miles: e.target.value, numbersFor: routeKey(values.from, values.to) }); setStatus(afterManualEdit) }} onBlur={() => void persist(latest.current)} onKeyDown={blurOnEnter} placeholder="Ej: 12.4" className={input} style={{ fontSize: '16px' }} />
        </div>
        <div>
          <label htmlFor="active-trip-minutes" className={label}>{values.roundTrip ? 'Tiempo total (minutos)' : 'Tiempo (minutos)'}</label>
          <input id="active-trip-minutes" type="text" inputMode="numeric" value={values.minutes} onChange={e => { set({ minutes: e.target.value.replaceAll(/\D/g, ''), numbersFor: routeKey(values.from, values.to) }); setStatus(afterManualEdit) }} onBlur={() => void persist(latest.current)} onKeyDown={blurOnEnter} placeholder="Ej: 28" className={input} style={{ fontSize: '16px' }} />
          {minutesHint && <div className="mt-0.5 text-[10px] text-ink-3">= {minutesHint}</div>}
        </div>
      </div>
      {bothPlaces ? (
        <div className="space-y-1.5 rounded-xl bg-ink/[0.03] px-2.5 py-2">
          <button
            type="button"
            onClick={() => void calculate(values.from.trim(), values.to.trim())}
            disabled={status.kind === 'loading'}
            className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-ink underline-offset-2 hover:underline disabled:opacity-50 touch-manipulation"
          >
            {/* "Calculando" va en el mismo renglón: al salir del campo nada se mueve
                (DETENER / TERMINAR quedan donde el dedo los va a tocar) */}
            {status.kind === 'loading' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Navigation className="h-3.5 w-3.5" />}
            {status.kind === 'loading'
              ? 'Calculando la ruta...'
              : values.miles || values.minutes ? 'Recalcular millas y tiempo' : 'Calcular millas y tiempo'}
          </button>
          {status.kind !== 'loading' && <CalcStatusLine status={status} editing />}
        </div>
      ) : (
        <p className="text-[11px] text-ink-3">Escribe la recogida y el destino: las millas y el tiempo se calculan solos y se guardan en el trabajo.</p>
      )}
      {bothPlaces && (
        <a href={mapsUrl(values.from.trim(), values.to.trim(), values.roundTrip, stopPlaces(stops))} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-[12px] font-semibold text-ink underline underline-offset-2">
          <ExternalLink className="h-3 w-3" /> Ver ruta en Google Maps
        </a>
      )}
      {saveError && <p className="text-[12px] text-red-600">{saveError}</p>}
      </div>
    </div>
    <TripPhotos endpoint={photosEndpoint(kind, entryId)} onChanged={ignoreMessage} onCount={onPhotoCount} framed onRead={applyReading} roundTrip={values.roundTrip} folded={photosFold} />
    </>
  )
}

// ── Sección ───────────────────────────────────────────────────────────────────

/**
 * Enlace a Google Maps con la ruta de A a B pasando por las paradas extra, o
 * A → paradas → B → A si es de ida y vuelta (lo abre la persona, no la app)
 */
function mapsUrl(from: string, to: string, roundTrip = false, stops: readonly string[] = []): string {
  const waypoints = (roundTrip ? [...stops, to] : stops).join('|')
  const params = new URLSearchParams({ api: '1', origin: from, destination: roundTrip ? from : to, ...(waypoints ? { waypoints } : {}), travelmode: 'driving' })
  return `https://www.google.com/maps/dir/?${params.toString()}`
}

interface TripSectionProps {
  readonly entry: TripEntry
  readonly editing: boolean
  readonly values: TripValues
  readonly onChange: Dispatch<SetStateAction<TripValues>>
  /** Cambió algo ya guardado (una captura o las millas calculadas): refrescar el trabajo */
  readonly onRefresh: (message: string) => void
  /** Por Hora (por defecto) o Por Pago */
  readonly kind?: TripKind
  /**
   * Se pliega: la compañía no tiene la ruta del viaje encendida y el trabajo
   * todavía no tiene ruta ni capturas, pero igual se pueden agregar. Cerrada
   * solo dice qué se agrega.
   */
  readonly fold?: Fold
  /** Viendo el trabajo: abre su edición en la ruta («Agregar recogida y destino») */
  readonly onEdit?: () => void
}

export function TripSection({ entry, editing, values, onChange, onRefresh, kind = 'hourly', fold, onEdit }: TripSectionProps) {
  const sc = 'mt-0.5 w-full px-3 py-2 text-sm border border-gray-200 rounded-lg bg-white focus:outline-none focus:ring-1 focus:ring-gray-900'
  const set = (patch: Partial<TripValues>) => onChange(current => ({ ...current, ...patch }))
  const minutesNumber = Number(values.minutes)
  const minutesHint = values.minutes.trim() && Number.isInteger(minutesNumber) && minutesNumber >= 60 ? formatTripMinutes(minutesNumber) : null

  const from = entry.tripFrom ?? ''
  const to = entry.tripTo ?? ''
  const savedRoundTrip = entry.tripRoundTrip === true
  const hasStats = entry.tripMiles != null || entry.tripMinutes != null
  // Las paradas extra de la hoja del viaje (si vino de un correo): la ruta pasa por ellas
  const stops = useTripStops(kind, entry.id)
  const hasStopPlaces = stops.some(stop => stop.kind === 'stop')

  // Estado del cálculo, guardado junto al modo (editar / ver) en que se pidió
  const [calc, setCalc] = useState<{ status: CalcStatus; editing: boolean }>({ status: { kind: 'idle' }, editing })
  const status: CalcStatus = calc.editing === editing ? calc.status : { kind: 'idle' }
  const loading = status.kind === 'loading'
  // Último viaje calculado: al salir de un campo solo se recalcula si cambió
  // la recogida o el destino (lo ya guardado con millas no se recalcula solo)
  const lastKey = useRef(from && to && hasStats ? routeKey(from, to) : '')
  const requestId = useRef(0)

  const calculate = async (a: string, b: string, roundTrip = values.roundTrip) => {
    const id = ++requestId.current
    lastKey.current = routeKey(a, b)
    setCalc({ status: { kind: 'loading' }, editing })
    try {
      const estimate = await fetchTripEstimate(a, b, roundTrip, await stopPlacesOf(kind, entry.id))
      if (id !== requestId.current) return
      // Solo si la persona no cambió las direcciones (ni el tipo de viaje) mientras tanto
      onChange(current => routeKey(current.from, current.to) === routeKey(a, b) && current.roundTrip === roundTrip
        ? { ...current, miles: String(estimate.miles), minutes: String(estimate.minutes), numbersFor: routeKey(a, b) }
        : current)
      setCalc({ status: { kind: 'done', estimate }, editing })
    } catch (e) {
      if (id !== requestId.current) return
      lastKey.current = ''
      setCalc({ status: { kind: 'error', message: e instanceof Error ? e.message : 'No se pudo calcular la ruta' }, editing })
    }
  }

  const bothPlaces = values.from.trim().length >= 3 && values.to.trim().length >= 3

  /** Al terminar de escribir una dirección: calcula si ya están A y B */
  const calcIfChanged = () => {
    if (!bothPlaces || routeKey(values.from, values.to) === lastKey.current) return
    void calculate(values.from.trim(), values.to.trim())
  }

  /** Trabajo ya guardado con A y B: calcula (pasando por las paradas extra) y guarda */
  const calculateAndSave = async () => {
    const id = ++requestId.current
    setCalc({ status: { kind: 'loading' }, editing })
    try {
      const estimate = await fetchTripEstimate(from, to, savedRoundTrip, await stopPlacesOf(kind, entry.id))
      await saveRouteNumbers(kind, entry.id, estimate.miles, estimate.minutes)
      if (id !== requestId.current) return
      onChange(current => ({ ...current, miles: String(estimate.miles), minutes: String(estimate.minutes), numbersFor: routeKey(from, to) }))
      lastKey.current = routeKey(from, to)
      setCalc({ status: { kind: 'done', estimate }, editing })
      onRefresh('Millas y tiempo guardados')
    } catch (e) {
      if (id !== requestId.current) return
      setCalc({ status: { kind: 'error', message: e instanceof Error ? e.message : 'No se pudo calcular la ruta' }, editing })
    }
  }

  /**
   * Lo leído en una captura del GPS. Editando: queda en el formulario (se
   * guarda con Guardar). Viendo: se guarda al instante en el trabajo.
   */
  const applyReading = async (read: TripRead) => {
    const id = ++requestId.current
    const outcome = await valuesWithReading(editing ? values : tripValuesOf(entry), read, await stopPlacesOf(kind, entry.id))
    if (id !== requestId.current) return
    if (!editing) await saveTripFields(kind, entry.id, tripPayload(outcome.values))
    lastKey.current = routeKey(outcome.values.from, outcome.values.to)
    onChange(outcome.values)
    setCalc({
      status: { kind: 'read', milesCalculated: outcome.milesCalculated, calcError: outcome.calcError, legs: outcome.legs, roundTrip: outcome.values.roundTrip },
      editing,
    })
    if (!editing) onRefresh(outcome.legs === 2 ? 'Viaje lleno con la ida y la vuelta' : 'Viaje lleno con la captura del GPS')
  }

  /** Solo ida ⇄ ida y vuelta (en el formulario; se guarda con Guardar) */
  const chooseRoundTrip = (roundTrip: boolean) => {
    if (values.roundTrip === roundTrip) return
    // Un cálculo en camino era del otro modo
    ++requestId.current
    const hadNumbers = Boolean(values.miles.trim() || values.minutes.trim())
    onChange(current => withRoundTrip(current, roundTrip))
    setCalc({ status: hadNumbers ? { kind: 'switched', roundTrip } : { kind: 'idle' }, editing })
    // Todavía sin millas: se calculan ya con el nuevo modo
    if (!hadNumbers && bothPlaces) void calculate(values.from.trim(), values.to.trim(), roundTrip)
  }

  /** Cambiaron un número a mano: el aviso del cálculo o de la captura ya no vale */
  const manualEdit = () => setCalc(current => ({ ...current, status: afterManualEdit(current.status) }))

  // Enter termina la dirección (y calcula), sin enviar el formulario donde lo hay (Por Pago)
  const blurOnEnter = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter') return
    e.preventDefault()
    e.currentTarget.blur()
  }

  // Plegada: no se ve nada más (ni se piden las capturas) hasta abrirla
  const shown = !fold || fold.open
  const bodyId = `trip-section-${kind}-${editing ? 'edit' : 'view'}-${entry.id || 'new'}`

  return (
    <div className="rounded-xl border border-gray-100 bg-gray-50 overflow-hidden">
      {fold ? (
        <button
          type="button"
          onClick={fold.toggle}
          aria-expanded={fold.open}
          aria-controls={bodyId}
          className={`flex w-full items-center gap-2 bg-white px-3 py-2 text-left touch-manipulation ${fold.open ? 'border-b border-gray-100' : ''}`}
        >
          <Route className="h-3.5 w-3.5 flex-shrink-0 text-gray-400" />
          <span className="flex-shrink-0 text-xs font-semibold uppercase tracking-wide text-gray-600">Viaje</span>
          <span className="min-w-0 flex-1 truncate text-right text-[12px] text-gray-500">{fold.open ? '' : 'Agregar ruta y captura del GPS'}</span>
          <span className="flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-full bg-ink/[0.05] text-ink-2">
            <ChevronDown className={`h-4 w-4 transition-transform duration-200 ${fold.open ? 'rotate-180' : ''}`} />
            <span className="sr-only">{fold.open ? 'Esconder' : 'Mostrar'}</span>
          </span>
        </button>
      ) : (
        <div className="flex items-center gap-2 px-3 py-2 border-b border-gray-100 bg-white">
          <Route className="h-3.5 w-3.5 text-gray-400" />
          <span className="text-xs font-semibold text-gray-600 uppercase tracking-wide">Viaje</span>
        </div>
      )}

      {shown && (
      <div id={fold ? bodyId : undefined}>
      {editing ? (
        <div className="p-3 space-y-2">
          <div>
            <label htmlFor="edit-trip-from" className="text-[11px] text-gray-500">Recogida (A)</label>
            <input id="edit-trip-from" type="text" value={values.from} maxLength={200} onChange={e => set({ from: e.target.value })} onBlur={calcIfChanged} onKeyDown={blurOnEnter} enterKeyHint="next" placeholder="Ej: 1234 NW 7th St, Miami" autoComplete="off" className={sc} style={{ fontSize: '16px' }} />
          </div>
          <StopsNote stops={stops} />
          <div>
            <label htmlFor="edit-trip-to" className="text-[11px] text-gray-500">Destino (B)</label>
            <input id="edit-trip-to" type="text" value={values.to} maxLength={200} onChange={e => set({ to: e.target.value })} onBlur={calcIfChanged} onKeyDown={blurOnEnter} enterKeyHint="done" placeholder="Ej: Miami International Airport" autoComplete="off" className={sc} style={{ fontSize: '16px' }} />
          </div>
          <RoundTripChoice value={values.roundTrip} onChange={chooseRoundTrip} />
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label htmlFor="edit-trip-miles" className="text-[11px] text-gray-500">{values.roundTrip ? 'Distancia total (millas)' : 'Distancia (millas)'}</label>
              <input id="edit-trip-miles" type="text" inputMode="decimal" value={values.miles} onChange={e => { set({ miles: e.target.value, numbersFor: routeKey(values.from, values.to) }); manualEdit() }} placeholder="Ej: 12.4" className={sc} style={{ fontSize: '16px' }} />
            </div>
            <div>
              <label htmlFor="edit-trip-minutes" className="text-[11px] text-gray-500">{values.roundTrip ? 'Tiempo total (minutos)' : 'Tiempo (minutos)'}</label>
              <input id="edit-trip-minutes" type="text" inputMode="numeric" value={values.minutes} onChange={e => { set({ minutes: e.target.value.replaceAll(/\D/g, ''), numbersFor: routeKey(values.from, values.to) }); manualEdit() }} placeholder="Ej: 28" className={sc} style={{ fontSize: '16px' }} />
              {minutesHint && <div className="mt-0.5 text-[10px] text-gray-400">= {minutesHint}</div>}
            </div>
          </div>
          {bothPlaces ? (
            <div className="space-y-1.5 rounded-lg border border-gray-200 bg-white px-2.5 py-2">
              <button
                type="button"
                onClick={() => void calculate(values.from.trim(), values.to.trim())}
                disabled={loading}
                className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-gray-800 underline-offset-2 hover:underline disabled:opacity-50 touch-manipulation"
              >
                <Navigation className="h-3.5 w-3.5" />
                {status.kind === 'done' ? 'Recalcular millas y tiempo' : 'Calcular millas y tiempo'}
              </button>
              <CalcStatusLine status={status} editing />
            </div>
          ) : (
            <p className="text-[11px] text-gray-400">Escribe la recogida y el destino: las millas y el tiempo se calculan solos.</p>
          )}
        </div>
      ) : (
        <div className="px-3 py-2.5">
          {from || to || stops.length > 0 ? (
            <ol className="relative space-y-3" aria-label="Ruta del viaje">
              <span aria-hidden className="absolute left-[5px] top-[14px] bottom-[14px] w-px bg-gray-300" />
              <li className="relative flex gap-3">
                <span aria-hidden className="mt-1 h-[11px] w-[11px] flex-shrink-0 rounded-full border-[3px] border-gray-900 bg-white" />
                <div className="min-w-0">
                  <div className="text-[10px] uppercase tracking-wide text-gray-400">Recogida</div>
                  <div className="text-sm font-semibold text-gray-900 break-words">{from || '—'}</div>
                </div>
              </li>
              <StopItems stops={stops} />
              <li className="relative flex gap-3">
                <span aria-hidden className="mt-1 h-[11px] w-[11px] flex-shrink-0 bg-gray-900" />
                <div className="min-w-0">
                  <div className="text-[10px] uppercase tracking-wide text-gray-400">Destino</div>
                  <div className="text-sm font-semibold text-gray-900 break-words">{to || '—'}</div>
                </div>
              </li>
              {savedRoundTrip && (
                <li className="relative flex gap-3">
                  <span aria-hidden className="mt-1 h-[11px] w-[11px] flex-shrink-0 rounded-full border-[3px] border-gray-900 bg-white" />
                  <div className="min-w-0">
                    <div className="text-[10px] uppercase tracking-wide text-gray-400">Regreso a la recogida</div>
                    <div className="text-sm font-semibold text-gray-900 break-words">{from || '—'}</div>
                  </div>
                </li>
              )}
            </ol>
          ) : !hasStats && (
            onEdit ? (
              <button
                type="button"
                onClick={onEdit}
                className="inline-flex items-center gap-1.5 rounded-lg border border-black bg-white px-3 py-2 text-[12px] font-semibold text-gray-900 hover:bg-gray-50 touch-manipulation"
              >
                <Navigation className="h-3.5 w-3.5" />
                Agregar recogida y destino
              </button>
            ) : (
              <span className="text-xs text-gray-400 italic">Sin ruta anotada · toca Editar para poner la recogida y el destino</span>
            )
          )}

          {hasStats && (
            <div className={`grid grid-cols-2 gap-2 ${from || to ? 'mt-3' : ''}`}>
              <div className="rounded-lg bg-white px-2.5 py-1.5 border border-gray-100">
                <div className="text-[10px] uppercase tracking-wide text-gray-400 flex items-center gap-1"><Route className="h-2.5 w-2.5" />{savedRoundTrip ? 'Distancia ida y vuelta' : 'Distancia'}</div>
                <div className="text-[15px] font-bold text-gray-900">{entry.tripMiles == null ? '—' : formatMiles(entry.tripMiles)}</div>
              </div>
              <div className="rounded-lg bg-white px-2.5 py-1.5 border border-gray-100">
                <div className="text-[10px] uppercase tracking-wide text-gray-400 flex items-center gap-1"><Clock className="h-2.5 w-2.5" />{savedRoundTrip ? 'Tiempo ida y vuelta' : 'Tiempo'}</div>
                <div className="text-[15px] font-bold text-gray-900">{entry.tripMinutes == null ? '—' : formatTripMinutes(entry.tripMinutes)}</div>
              </div>
            </div>
          )}

          {from && to && !hasStats && (
            <div className="mt-3 space-y-1.5">
              <button
                type="button"
                onClick={() => void calculateAndSave()}
                disabled={loading}
                className="inline-flex items-center gap-1.5 rounded-lg border border-black bg-white px-3 py-2 text-[12px] font-semibold text-gray-900 hover:bg-gray-50 disabled:opacity-50 touch-manipulation"
              >
                {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Navigation className="h-3.5 w-3.5" />}
                {loading ? 'Calculando...' : 'Calcular millas y tiempo'}
              </button>
              {status.kind === 'error' && <CalcStatusLine status={status} editing={false} />}
            </div>
          )}

          {/* Con paradas extra: las millas guardadas pueden ser de antes (sin pasar por ellas) */}
          {from && to && hasStats && hasStopPlaces && status.kind !== 'done' && (
            <div className="mt-2 space-y-1.5">
              <button
                type="button"
                onClick={() => void calculateAndSave()}
                disabled={loading}
                className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-gray-800 underline-offset-2 hover:underline disabled:opacity-50 touch-manipulation"
              >
                {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Navigation className="h-3.5 w-3.5" />}
                {loading ? 'Calculando...' : 'Recalcular millas y tiempo pasando por las paradas'}
              </button>
              {status.kind === 'error' && <CalcStatusLine status={status} editing={false} />}
            </div>
          )}

          {(status.kind === 'done' || status.kind === 'read') && hasStats && (
            <div className="mt-2"><CalcStatusLine status={status} editing={false} /></div>
          )}

          {from && to && (
            <a
              href={mapsUrl(from, to, savedRoundTrip, stopPlaces(stops))}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-2.5 inline-flex items-center gap-1 text-[12px] font-semibold text-gray-700 underline underline-offset-2"
            >
              <ExternalLink className="h-3 w-3" /> Ver ruta en Google Maps
            </a>
          )}
        </div>
      )}

      {entry.id ? (
        <TripPhotos endpoint={photosEndpoint(kind, entry.id)} onChanged={onRefresh} onRead={applyReading} roundTrip={editing ? values.roundTrip : savedRoundTrip} />
      ) : (
        <p className="border-t border-gray-100 px-3 py-2.5 text-[11px] text-gray-400">Guarda el trabajo y luego ábrelo para agregar la captura del GPS.</p>
      )}
      </div>
      )}
    </div>
  )
}
