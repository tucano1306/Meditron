'use client'

// Ruta del viaje de un trabajo, como el recibo de Uber: recogida (A) →
// destino (B), millas y tiempo, más las capturas del GPS con el recorrido.
// Las capturas se guardan al momento (no esperan al botón Guardar); la ruta
// escrita se guarda junto con el resto del trabajo.

import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react'
import { createPortal } from 'react-dom'
import { Route, ImagePlus, Loader2, X, Download, Trash2, ExternalLink, Clock, Navigation, CheckCircle2, Camera, ChevronLeft, ChevronRight, ScanText, ArrowRight, ArrowLeftRight } from 'lucide-react'
import { formatMiles, formatTripMinutes } from '@/lib/display'
import { MAX_TRIP_PHOTOS, tripPhotoUrl, type TripPhotoInfo } from '@/lib/trip-photos'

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

export function fetchTripRoute(from: string, to: string): Promise<RouteEstimate> {
  const key = routeKey(from, to)
  const pending = routeRequests.get(key)
  if (pending) return pending
  const request = (async () => {
    let res: Response
    try {
      res = await fetch('/api/trip-route', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ from: from.trim(), to: to.trim() }),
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

/** Millas y tiempo del viaje: solo la ida, o la ida más la vuelta (B → A) */
async function fetchTripEstimate(from: string, to: string, roundTrip: boolean): Promise<RouteEstimate> {
  if (!roundTrip) return fetchTripRoute(from, to)
  const [there, back] = await Promise.all([fetchTripRoute(from, to), fetchTripRoute(to, from)])
  return {
    miles: Math.round((there.miles + back.miles) * 10) / 10,
    minutes: there.minutes + back.minutes,
    from: there.from,
    to: there.to,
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
 * anterior), los calcula. Si el servicio de mapas tarda más de 10 s o falla,
 * devuelve los valores tal cual (luego se pueden calcular desde la sección Viaje).
 */
export async function withRouteEstimate(values: TripValues): Promise<TripValues> {
  if (!needsRouteCalc(values)) return values
  try {
    const timeout = new Promise<never>((_, reject) => setTimeout(() => reject(new Error('timeout')), 10_000))
    const route = await Promise.race([fetchTripEstimate(values.from, values.to, values.roundTrip), timeout])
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
async function valuesWithReading(current: TripValues, read: TripRead): Promise<ReadOutcome> {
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
      const estimate = await fetchTripEstimate(from, to, current.roundTrip)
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
        <div className="break-words">A: {estimate.from}</div>
        <div className="break-words">B: {estimate.to}</div>
        <div className="text-gray-400">
          {editing ? 'Si tu GPS marcó otra cosa, corrígelo aquí.' : 'Si tu GPS marcó otra cosa, toca Editar para corregirlo.'}
        </div>
      </div>
    )
  }
  return null
}

// ── Compresión de la captura ──────────────────────────────────────────────────

/** Lado mayor de la imagen guardada: el texto del GPS se sigue leyendo bien */
const MAX_SIDE = 1800
const JPEG_QUALITY = 0.8

async function loadImage(file: File): Promise<{ source: CanvasImageSource; width: number; height: number; release: () => void }> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file)
      return { source: bitmap, width: bitmap.width, height: bitmap.height, release: () => bitmap.close() }
    } catch { /* se intenta con <img> */ }
  }
  const url = URL.createObjectURL(file)
  const img = new Image()
  img.src = url
  try {
    await img.decode()
  } catch {
    URL.revokeObjectURL(url)
    throw new Error('No se pudo leer la imagen. Usa una captura de pantalla (JPG o PNG).')
  }
  return { source: img, width: img.naturalWidth, height: img.naturalHeight, release: () => URL.revokeObjectURL(url) }
}

/** Reduce la captura a JPEG (máx. MAX_SIDE px) para que suba rápido y ocupe poco */
async function compressImage(file: File): Promise<{ blob: Blob; width: number; height: number }> {
  const image = await loadImage(file)
  try {
    const scale = Math.min(1, MAX_SIDE / Math.max(image.width, image.height))
    const width = Math.max(1, Math.round(image.width * scale))
    const height = Math.max(1, Math.round(image.height * scale))
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('No se pudo procesar la imagen')
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, width, height)
    ctx.drawImage(image.source, 0, 0, width, height)
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', JPEG_QUALITY))
    if (!blob) throw new Error('No se pudo procesar la imagen')
    // Si la original ya era más liviana y del mismo tamaño, se sube tal cual
    const keepOriginal = scale === 1 && file.size <= blob.size && ['image/jpeg', 'image/webp'].includes(file.type)
    return { blob: keepOriginal ? file : blob, width, height }
  } finally {
    image.release()
  }
}

// ── Visor a pantalla completa ─────────────────────────────────────────────────

interface ViewerProps {
  readonly photos: readonly TripPhotoInfo[]
  /** La que se está viendo */
  readonly index: number
  readonly onIndexChange: (index: number) => void
  readonly onClose: () => void
  readonly onDelete: (photo: TripPhotoInfo) => Promise<boolean>
  /** Llenar el viaje con los datos de esta captura (si la app puede leerla) */
  readonly onUse?: (photo: TripPhotoInfo) => void
  /** Texto del botón de llenar el viaje */
  readonly useLabel?: string
}

/** Distancia del dedo (px) a partir de la cual el gesto cuenta como deslizar */
const SWIPE_START = 8
/** Hasta cuánto se puede agrandar la captura */
const MAX_ZOOM = 4
/** Zoom del doble toque */
const TAP_ZOOM = 2.5
/** Tiempo máximo entre los dos toques de un doble toque */
const DOUBLE_TAP_MS = 300
/** Lo que se puede mover el dedo y que siga contando como toque */
const TAP_SLOP = 10

interface Point { readonly x: number; readonly y: number }
/** Zoom de la captura `index`: escala y cuánto está corrida desde el centro */
interface Zoom { readonly index: number; readonly s: number; readonly x: number; readonly y: number }
/** Centro y tamaño del área del visor y tamaño de la foto sin zoom */
interface Box { readonly cx: number; readonly cy: number; readonly bw: number; readonly bh: number; readonly iw: number; readonly ih: number }
type Gesture =
  | { readonly kind: 'wait' } // un dedo abajo, todavía no se sabe qué gesto es
  | { readonly kind: 'off' } // gesto que no hace nada
  | { readonly kind: 'swipe'; readonly width: number }
  | { readonly kind: 'pan'; readonly start: Point; readonly from: Zoom; readonly box: Box }
  | { readonly kind: 'pinch'; readonly dist: number; readonly anchor: Point; readonly s0: number; readonly box: Box }

const noZoom = (index: number): Zoom => ({ index, s: 1, x: 0, y: 0 })
const clampNum = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))
const midpoint = (a: Point, b: Point): Point => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })

function measureBox(area: HTMLElement | null, img: HTMLImageElement | null): Box | null {
  if (!area || !img) return null
  const r = area.getBoundingClientRect()
  return { cx: r.left + r.width / 2, cy: r.top + r.height / 2, bw: r.width, bh: r.height, iw: img.offsetWidth, ih: img.offsetHeight }
}

/** No deja que la foto agrandada se salga dejando un borde negro adentro de la pantalla */
function fitZoom(z: Zoom, box: Box): Zoom {
  if (z.s <= 1) return noZoom(z.index)
  const maxX = Math.max(0, (box.iw * z.s - box.bw) / 2)
  const maxY = Math.max(0, (box.ih * z.s - box.bh) / 2)
  return { ...z, x: clampNum(z.x, -maxX, maxX), y: clampNum(z.y, -maxY, maxY) }
}

/** Cambia la escala a `s` dejando quieto el punto de la pantalla `at` */
function zoomAround(v: Zoom, s: number, at: Point, box: Box): Zoom {
  const px = (at.x - box.cx - v.x) / v.s
  const py = (at.y - box.cy - v.y) / v.s
  return fitZoom({ index: v.index, s, x: at.x - box.cx - s * px, y: at.y - box.cy - s * py }, box)
}

function PhotoViewer({ photos, index, onIndexChange, onClose, onDelete, onUse, useLabel = 'Llenar el viaje con esta captura' }: ViewerProps) {
  const [confirming, setConfirming] = useState(false)
  const [deleting, setDeleting] = useState(false)
  // Cuánto se arrastró la tira de fotos mientras el dedo está abajo (null = suelta)
  const [drag, setDrag] = useState<number | null>(null)
  // Zoom de la captura que se está viendo (al pasar a otra vuelve a 1)
  const [zoom, setZoom] = useState<Zoom>(() => noZoom(index))
  // Hay dedos moviendo o pellizcando la foto: sin animación, sigue al dedo
  const [gesturing, setGesturing] = useState(false)
  const areaRef = useRef<HTMLDivElement>(null)
  const imgRef = useRef<HTMLImageElement>(null)
  // El último zoom aplicado (los eventos del dedo llegan más rápido que el render)
  const live = useRef<Zoom>(zoom)
  const pointers = useRef(new Map<number, Point>())
  const gesture = useRef<Gesture | null>(null)
  // Dónde bajó el primer dedo, y si es el segundo toque de un doble toque
  const down = useRef<{ x: number; y: number; time: number; double: boolean } | null>(null)
  // El dedo no se movió (todavía puede ser un toque)
  const tap = useRef(false)
  const lastTap = useRef<{ x: number; y: number; time: number } | null>(null)
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const total = photos.length
  const photo = photos[index]
  const view = zoom.index === index ? zoom : noZoom(index)
  const hasPhoto = photo !== undefined

  const go = useCallback((delta: number) => {
    const next = Math.min(total - 1, Math.max(0, index + delta))
    if (next === index) return
    setConfirming(false)
    live.current = noZoom(next)
    setZoom(live.current)
    onIndexChange(next)
  }, [index, total, onIndexChange])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
      else if (e.key === 'ArrowLeft') go(-1)
      else if (e.key === 'ArrowRight') go(1)
    }
    globalThis.addEventListener('keydown', onKey)
    return () => globalThis.removeEventListener('keydown', onKey)
  }, [onClose, go])

  // Rueda del mouse (o pellizco del trackpad) en la computadora: zoom donde está el cursor.
  // Va aparte porque React no deja frenar el scroll de la página desde onWheel.
  useEffect(() => {
    const area = areaRef.current
    if (!area || !hasPhoto) return
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      const box = measureBox(area, imgRef.current)
      if (!box) return
      const v = live.current.index === index ? live.current : noZoom(index)
      const s = clampNum(v.s * Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.002)), 1, MAX_ZOOM)
      if (s === v.s) return
      const next = s < 1.05 && s < v.s ? noZoom(index) : zoomAround(v, s, { x: e.clientX, y: e.clientY }, box)
      live.current = next
      setZoom(next)
    }
    area.addEventListener('wheel', onWheel, { passive: false })
    return () => area.removeEventListener('wheel', onWheel)
  }, [index, hasPhoto])

  // Si se cierra antes de que venza la espera del toque, no queda nada pendiente
  useEffect(() => {
    const timer = closeTimer
    return () => { if (timer.current) clearTimeout(timer.current) }
  }, [])

  const current = () => (live.current.index === index ? live.current : noZoom(index))
  const commit = (next: Zoom) => {
    live.current = next
    setZoom(next)
  }
  const measure = () => measureBox(areaRef.current, imgRef.current)
  const cancelClose = () => {
    if (closeTimer.current) clearTimeout(closeTimer.current)
    closeTimer.current = null
  }

  // Con zoom casi en 1, vuelve a la foto entera y centrada
  const settle = () => {
    const v = current()
    if (v.s !== 1 && v.s < 1.05) commit(noZoom(index))
  }

  const startPinch = () => {
    const [a, b] = [...pointers.current.values()]
    const box = measure()
    if (!a || !b || !box) { gesture.current = { kind: 'off' }; return }
    const v = current()
    const mid = midpoint(a, b)
    gesture.current = {
      kind: 'pinch',
      dist: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)),
      // El punto de la foto que quedó entre los dedos: se mantiene entre los dedos
      anchor: { x: (mid.x - box.cx - v.x) / v.s, y: (mid.y - box.cy - v.y) / v.s },
      s0: v.s,
      box,
    }
    setGesturing(true)
  }

  const startPan = (start: Point) => {
    const box = measure()
    gesture.current = box ? { kind: 'pan', start, from: current(), box } : { kind: 'off' }
    setGesturing(true)
  }

  // Doble toque: agranda donde se tocó, o vuelve a la foto entera
  const toggleZoom = (at: Point) => {
    const box = measure()
    if (!box) return
    const v = current()
    commit(v.s > 1 ? noZoom(index) : zoomAround(v, TAP_ZOOM, at, box))
  }

  const onTap = (at: Point, double: boolean) => {
    if (double) { toggleZoom(at); return }
    lastTap.current = { x: at.x, y: at.y, time: Date.now() }
    // Un toque sin zoom cierra el visor, como antes (espera por si es un doble toque)
    if (current().s === 1) closeTimer.current = setTimeout(onClose, DOUBLE_TAP_MS)
  }

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return
    // Las flechas son botones: su clic no es un gesto sobre la foto
    if (e.target instanceof Element && e.target.closest('button')) return
    try {
      e.currentTarget.setPointerCapture(e.pointerId)
    } catch {
      // Sin captura igual funciona mientras el dedo siga sobre el visor
    }
    cancelClose()
    const points = pointers.current
    points.set(e.pointerId, { x: e.clientX, y: e.clientY })
    if (points.size === 1) {
      const now = Date.now()
      const prev = lastTap.current
      const double = !!prev && now - prev.time < DOUBLE_TAP_MS && Math.hypot(e.clientX - prev.x, e.clientY - prev.y) < 40
      down.current = { x: e.clientX, y: e.clientY, time: now, double }
      lastTap.current = null
      tap.current = true
      gesture.current = { kind: 'wait' }
    } else if (points.size === 2) {
      // Dos dedos: pellizcar para hacer zoom
      tap.current = false
      setDrag(null)
      startPinch()
    }
  }

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const points = pointers.current
    const g = gesture.current
    const start = down.current
    if (!points.has(e.pointerId) || !g || !start) return
    points.set(e.pointerId, { x: e.clientX, y: e.clientY })
    const dx = e.clientX - start.x
    const dy = e.clientY - start.y
    if (Math.hypot(dx, dy) > TAP_SLOP) tap.current = false

    if (g.kind === 'pinch') {
      const [a, b] = [...points.values()]
      if (!a || !b) return
      const s = clampNum(g.s0 * Math.hypot(a.x - b.x, a.y - b.y) / g.dist, 1, MAX_ZOOM)
      const mid = midpoint(a, b)
      commit(fitZoom({ index, s, x: mid.x - g.box.cx - s * g.anchor.x, y: mid.y - g.box.cy - s * g.anchor.y }, g.box))
    } else if (g.kind === 'pan') {
      commit(fitZoom({ ...g.from, x: g.from.x + e.clientX - g.start.x, y: g.from.y + e.clientY - g.start.y }, g.box))
    } else if (g.kind === 'swipe') {
      // En la primera y la última la tira se resiste (no hay más fotos)
      const atEdge = (dx > 0 && index === 0) || (dx < 0 && index === total - 1)
      setDrag(atEdge ? dx / 3 : dx)
    } else if (g.kind === 'wait' && Math.hypot(dx, dy) >= SWIPE_START) {
      if (current().s > 1) {
        // Con zoom: el dedo mueve la foto
        startPan({ x: start.x, y: start.y })
      } else if (total > 1 && Math.abs(dx) > Math.abs(dy)) {
        // Sin zoom, de lado: pasa a la otra captura
        gesture.current = { kind: 'swipe', width: e.currentTarget.clientWidth || 1 }
      } else {
        gesture.current = { kind: 'off' }
      }
    }
  }

  const onPointerEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    const points = pointers.current
    if (!points.delete(e.pointerId)) return
    const g = gesture.current
    if (points.size >= 2) { startPinch(); return }
    if (points.size === 1) {
      // De dos dedos a uno: con zoom, el que queda sigue moviendo la foto
      const [rest] = [...points.values()]
      if (g?.kind === 'pinch' && rest && current().s > 1) {
        startPan(rest)
      } else {
        gesture.current = { kind: 'off' }
        settle()
      }
      return
    }

    // Se levantó el último dedo
    const start = down.current
    gesture.current = null
    down.current = null
    setGesturing(false)
    if (g?.kind === 'swipe') {
      if (start && e.type === 'pointerup') {
        const dx = e.clientX - start.x
        const fast = Math.abs(dx) / Math.max(1, Date.now() - start.time) > 0.5
        if (Math.abs(dx) > Math.min(80, g.width * 0.2) || fast) go(dx < 0 ? 1 : -1)
      }
      setDrag(null)
      return
    }
    settle()
    if (e.type === 'pointerup' && tap.current && start && Date.now() - start.time < 500) {
      onTap({ x: e.clientX, y: e.clientY }, start.double)
    }
  }

  const remove = async () => {
    if (!photo) return
    setDeleting(true)
    const ok = await onDelete(photo)
    setDeleting(false)
    if (ok) onClose()
  }

  if (!photo) return null

  const arrow = 'absolute top-1/2 z-10 hidden -translate-y-1/2 rounded-full bg-white/10 p-2.5 text-white hover:bg-white/20 sm:block'

  return createPortal(
    <div role="dialog" aria-modal="true" aria-label="Captura del GPS" className="fixed inset-0 z-[10000] flex flex-col bg-black/95">
      <div className="flex items-center justify-between gap-2 px-3 py-2 text-white" style={{ paddingTop: 'max(0.5rem, env(safe-area-inset-top))' }}>
        <span className="text-[13px] font-semibold">Captura {index + 1} de {total}</span>
        <button type="button" onClick={onClose} aria-label="Cerrar captura" className="rounded-xl bg-white/10 p-2 hover:bg-white/20">
          <X className="h-5 w-5" />
        </button>
      </div>
      <div
        ref={areaRef}
        className="relative min-h-0 flex-1 overflow-hidden"
        // Los gestos los maneja el visor (la página no deja hacer zoom con los dedos)
        style={{ touchAction: 'none', cursor: view.s > 1 ? 'grab' : undefined }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerEnd}
        onPointerCancel={onPointerEnd}
      >
        {/* Todas las fotos en fila: se desliza la fila con el dedo */}
        <div
          className="flex h-full"
          style={{
            transform: `translateX(calc(${-index * 100}% + ${drag ?? 0}px))`,
            transition: drag === null ? 'transform 250ms ease-out' : 'none',
          }}
        >
          {photos.map((p, i) => (
            <div
              key={p.id}
              aria-hidden={i !== index}
              className="flex h-full w-full flex-shrink-0 items-center justify-center px-2"
            >
              {/* eslint-disable-next-line @next/next/no-img-element -- la imagen sale de la API con sesión */}
              <img
                ref={i === index ? imgRef : undefined}
                src={tripPhotoUrl(p.id)}
                alt={`Captura del GPS ${i + 1}`}
                draggable={false}
                loading={Math.abs(i - index) <= 1 ? 'eager' : 'lazy'}
                className="max-h-full max-w-full select-none rounded-lg object-contain"
                style={i === index ? {
                  transform: `translate(${view.x}px, ${view.y}px) scale(${view.s})`,
                  transition: gesturing ? 'none' : 'transform 200ms ease-out',
                } : undefined}
              />
            </div>
          ))}
        </div>
        {/* En computadora: flechas (en el celular se desliza con el dedo) */}
        {index > 0 && (
          <button type="button" onClick={() => go(-1)} aria-label="Captura anterior" className={`${arrow} left-3`}>
            <ChevronLeft className="h-5 w-5" />
          </button>
        )}
        {index < total - 1 && (
          <button type="button" onClick={() => go(1)} aria-label="Captura siguiente" className={`${arrow} right-3`}>
            <ChevronRight className="h-5 w-5" />
          </button>
        )}
      </div>
      {total > 1 && (
        <div className="flex items-center justify-center gap-1.5 pt-3" aria-hidden>
          {photos.map((p, i) => (
            <span key={p.id} className={`h-1.5 rounded-full transition-all ${i === index ? 'w-4 bg-white' : 'w-1.5 bg-white/35'}`} />
          ))}
        </div>
      )}
      {onUse && (
        <div className="flex justify-center px-3 pt-3">
          <button
            type="button"
            onClick={() => onUse(photo)}
            className="inline-flex items-center gap-1.5 rounded-xl bg-white px-4 py-2.5 text-[13px] font-semibold text-gray-900 hover:bg-gray-100"
          >
            <ScanText className="h-4 w-4" /> {useLabel}
          </button>
        </div>
      )}
      <div className="flex items-center justify-center gap-2 px-3 py-3" style={{ paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom))' }}>
        <a
          href={tripPhotoUrl(photo.id)}
          download
          className="inline-flex items-center gap-1.5 rounded-xl bg-white/10 px-4 py-2.5 text-[13px] font-semibold text-white hover:bg-white/20"
        >
          <Download className="h-4 w-4" /> Descargar
        </a>
        {confirming ? (
          <>
            <button type="button" onClick={remove} disabled={deleting} className="inline-flex items-center gap-1.5 rounded-xl bg-red-600 px-4 py-2.5 text-[13px] font-semibold text-white disabled:opacity-60">
              {deleting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
              {deleting ? 'Borrando...' : 'Sí, borrar'}
            </button>
            <button type="button" onClick={() => setConfirming(false)} disabled={deleting} className="rounded-xl bg-white/10 px-4 py-2.5 text-[13px] font-semibold text-white">
              No
            </button>
          </>
        ) : (
          <button type="button" onClick={() => setConfirming(true)} className="inline-flex items-center gap-1.5 rounded-xl bg-white/10 px-4 py-2.5 text-[13px] font-semibold text-red-300 hover:bg-white/20">
            <Trash2 className="h-4 w-4" /> Borrar
          </button>
        )}
      </div>
    </div>,
    document.body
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
}

function TripPhotos({ endpoint, onChanged, onCount, framed = false, onRead, roundTrip = false }: TripPhotosProps) {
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

  return (
    <div className={framed ? 'rounded-[8px] border border-[rgba(55,53,47,0.09)] bg-white p-3' : 'border-t border-gray-100 px-3 py-2.5'}>
      <div className="mb-2 flex items-center justify-between">
        {framed ? (
          <span className="flex items-center gap-2 text-[13px] text-[#787774]"><Camera className="h-3.5 w-3.5" />Captura del GPS</span>
        ) : (
          <span className="text-[10px] uppercase tracking-wide text-gray-400">Captura del GPS</span>
        )}
        <span className="text-[10px] text-gray-400">{list.length}/{MAX_TRIP_PHOTOS}</span>
      </div>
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
      {viewing !== null && list[viewing] && (
        <PhotoViewer
          photos={list}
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
  const option = (selected: boolean) => `inline-flex flex-1 items-center justify-center gap-1.5 rounded-[6px] border px-2 py-2 text-[12px] font-semibold touch-manipulation ${
    selected ? 'border-[#37352f] bg-[#37352f] text-white' : 'border-[rgba(55,53,47,0.16)] bg-white text-[#37352f] hover:bg-[rgba(55,53,47,0.04)]'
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
      const estimate = await fetchTripEstimate(a, b, latest.current.roundTrip)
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
    const outcome = await valuesWithReading(latest.current, read)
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

  const input = 'mt-1 w-full rounded-[4px] border border-[rgba(55,53,47,0.16)] bg-white px-2.5 py-2 text-[#37352f] placeholder:text-[#b4b4b0] focus:border-[#37352f] focus:outline-none'
  const label = 'text-[11px] text-[#787774]'
  const minutesNumber = Number(values.minutes)
  const minutesHint = values.minutes.trim() && Number.isInteger(minutesNumber) && minutesNumber >= 60 ? formatTripMinutes(minutesNumber) : null

  return (
    <>
    <div className="space-y-2 rounded-[8px] border border-[rgba(55,53,47,0.09)] bg-white p-3">
      <div className="flex items-center gap-2 text-[13px] text-[#787774]"><Route className="h-3.5 w-3.5" />Viaje</div>
      <div>
        <label htmlFor="active-trip-from" className={label}>Recogida (A)</label>
        <input id="active-trip-from" type="text" value={values.from} maxLength={200} onChange={e => set({ from: e.target.value })} onBlur={() => void commitPlaces()} onKeyDown={blurOnEnter} enterKeyHint="next" placeholder="Ej: 1234 NW 7th St, Miami" autoComplete="off" className={input} style={{ fontSize: '16px' }} />
      </div>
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
          {minutesHint && <div className="mt-0.5 text-[10px] text-[#9b9a97]">= {minutesHint}</div>}
        </div>
      </div>
      {bothPlaces ? (
        <div className="space-y-1.5 rounded-[6px] bg-[rgba(55,53,47,0.03)] px-2.5 py-2">
          <button
            type="button"
            onClick={() => void calculate(values.from.trim(), values.to.trim())}
            disabled={status.kind === 'loading'}
            className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-[#37352f] underline-offset-2 hover:underline disabled:opacity-50 touch-manipulation"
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
        <p className="text-[11px] text-[#9b9a97]">Escribe la recogida y el destino: las millas y el tiempo se calculan solos y se guardan en el trabajo.</p>
      )}
      {bothPlaces && (
        <a href={mapsUrl(values.from.trim(), values.to.trim(), values.roundTrip)} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-[12px] font-semibold text-[#37352f] underline underline-offset-2">
          <ExternalLink className="h-3 w-3" /> Ver ruta en Google Maps
        </a>
      )}
      {saveError && <p className="text-[12px] text-red-600">{saveError}</p>}
    </div>
    <TripPhotos endpoint={photosEndpoint(kind, entryId)} onChanged={ignoreMessage} onCount={onPhotoCount} framed onRead={applyReading} roundTrip={values.roundTrip} />
    </>
  )
}

// ── Sección ───────────────────────────────────────────────────────────────────

/** Enlace a Google Maps con la ruta de A a B, o A → B → A si es de ida y vuelta (lo abre la persona, no la app) */
function mapsUrl(from: string, to: string, roundTrip = false): string {
  const params = new URLSearchParams(roundTrip
    ? { api: '1', origin: from, destination: from, waypoints: to, travelmode: 'driving' }
    : { api: '1', origin: from, destination: to, travelmode: 'driving' })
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
}

export function TripSection({ entry, editing, values, onChange, onRefresh, kind = 'hourly' }: TripSectionProps) {
  const sc = 'mt-0.5 w-full px-3 py-2 text-sm border border-gray-200 rounded-lg bg-white focus:outline-none focus:ring-1 focus:ring-gray-900'
  const set = (patch: Partial<TripValues>) => onChange(current => ({ ...current, ...patch }))
  const minutesNumber = Number(values.minutes)
  const minutesHint = values.minutes.trim() && Number.isInteger(minutesNumber) && minutesNumber >= 60 ? formatTripMinutes(minutesNumber) : null

  const from = entry.tripFrom ?? ''
  const to = entry.tripTo ?? ''
  const savedRoundTrip = entry.tripRoundTrip === true
  const hasStats = entry.tripMiles != null || entry.tripMinutes != null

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
      const estimate = await fetchTripEstimate(a, b, roundTrip)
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

  /** Trabajo ya guardado con A y B pero sin millas: calcula y guarda */
  const calculateAndSave = async () => {
    const id = ++requestId.current
    setCalc({ status: { kind: 'loading' }, editing })
    try {
      const estimate = await fetchTripEstimate(from, to, savedRoundTrip)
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
    const outcome = await valuesWithReading(editing ? values : tripValuesOf(entry), read)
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

  return (
    <div className="rounded-xl border border-gray-100 bg-gray-50 overflow-hidden">
      <div className="flex items-center gap-2 px-3 py-2 border-b border-gray-100 bg-white">
        <Route className="h-3.5 w-3.5 text-gray-400" />
        <span className="text-xs font-semibold text-gray-600 uppercase tracking-wide">Viaje</span>
      </div>

      {editing ? (
        <div className="p-3 space-y-2">
          <div>
            <label htmlFor="edit-trip-from" className="text-[11px] text-gray-500">Recogida (A)</label>
            <input id="edit-trip-from" type="text" value={values.from} maxLength={200} onChange={e => set({ from: e.target.value })} onBlur={calcIfChanged} onKeyDown={blurOnEnter} enterKeyHint="next" placeholder="Ej: 1234 NW 7th St, Miami" autoComplete="off" className={sc} style={{ fontSize: '16px' }} />
          </div>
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
          {from || to ? (
            <ol className="relative space-y-3" aria-label="Ruta del viaje">
              <span aria-hidden className="absolute left-[5px] top-[14px] bottom-[14px] w-px bg-gray-300" />
              <li className="relative flex gap-3">
                <span aria-hidden className="mt-1 h-[11px] w-[11px] flex-shrink-0 rounded-full border-[3px] border-gray-900 bg-white" />
                <div className="min-w-0">
                  <div className="text-[10px] uppercase tracking-wide text-gray-400">Recogida</div>
                  <div className="text-sm font-semibold text-gray-900 break-words">{from || '—'}</div>
                </div>
              </li>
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
          ) : (
            !hasStats && <span className="text-xs text-gray-400 italic">Sin ruta anotada · toca Editar para poner la recogida y el destino</span>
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

          {(status.kind === 'done' || status.kind === 'read') && hasStats && (
            <div className="mt-2"><CalcStatusLine status={status} editing={false} /></div>
          )}

          {from && to && (
            <a
              href={mapsUrl(from, to, savedRoundTrip)}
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
  )
}
