// Trip del tablero de la jornada (opcional): la distancia y el promedio (mpg)
// que marca el carro al empezar el día y al terminarlo. Con las dos lecturas se
// sabe cuántas millas se manejaron y cuántos galones se gastaron ese día:
//   - Trip en cero al empezar: millas = D, galones = D ÷ mpg
//   - Sin ponerlo en cero (sigue como quedó el día anterior, o se le toma foto
//     al empezar): millas = D2 − D1, galones = D2 ÷ M2 − D1 ÷ M1
// Esos galones se reparten entre los trabajos del día (ver fuel-tanks.ts). No
// cambian lo que costó la gasolina (eso lo dicen los tickets): solo reparten
// mejor el tanque. Si falta una lectura, no cuadra o el redondeo del tablero la
// hace imprecisa, los trabajos de ese día se reparten como siempre.
// Sin dependencias del servidor: lo usan la API y la app.

import type { Result } from './input'

/** Lo que puede marcar el Trip: distancia (mi) y promedio (mpg) */
export const METER_LIMITS = { miles: 999_999.9, mpgMin: 1, mpgMax: 99.9 } as const
/** Millas posibles en una jornada */
const DAY_MILES_MAX = 3000
/** mpg posible de lo medido: fuera de esto la lectura no cuadra */
const MPG_MIN = 3
const MPG_MAX = 100
/** Lo más que puede fallar la cuenta por el redondeo del tablero (10 %, o 0.05 gal si se manejó muy poco) */
const MAX_ERROR_SHARE = 0.1
const MAX_ERROR_GALLONS = 0.05

/** Las cuatro lecturas como se guardan (al empezar, 0 millas = lo puso en cero) */
export interface TripMeterValues {
  startMiles: number | null
  startMpg: number | null
  endMiles: number | null
  endMpg: number | null
}

/** Una lectura del Trip */
export interface MeterReading {
  miles: number
  /** null solo al empezar en cero */
  mpg: number | null
}

export type TripMeasure =
  /** Sin lecturas */
  | { status: 'none' }
  /** Solo al empezar: falta la de al terminar */
  | { status: 'start' }
  /** Solo al terminar: falta saber cómo empezó */
  | { status: 'end' }
  | { status: 'ok'; miles: number; gallons: number; mpg: number }
  /** No cuadra (se puso en cero a medio día, o un número mal escrito) */
  | { status: 'mismatch' }
  /** El Trip llevaba muchas millas: el redondeo del tablero da un error muy grande */
  | { status: 'imprecise' }

/** Un trabajo de la jornada y su parte de los galones que marcó el Trip */
export interface DayMeterJob {
  id: string
  kind: 'payment' | 'hourly'
  name: string | null
  color: string | null
  jobNumber: string | null
  /** ISO */
  startTime: string
  /** null si la jornada no tiene una medida que sirva */
  gallons: number | null
}

/** Cómo quedó el Trip al terminar una jornada anterior */
export interface PreviousReading {
  /** YYYY-MM-DD */
  date: string
  reading: MeterReading
}

/** Lo que devuelve la API del Trip de una jornada */
export interface DayMeterSummary {
  date: string
  values: TripMeterValues
  /** Cómo quedó el Trip la última jornada anterior que lo anotó (si no se puso en cero, se sigue de ahí) */
  previous: PreviousReading | null
  measure: TripMeasure
  /** Trabajos terminados (y cerrados) del día hechos con el vehículo */
  jobs: DayMeterJob[]
}

export const EMPTY_METER: TripMeterValues = { startMiles: null, startMpg: null, endMiles: null, endMpg: null }

const round = (n: number, digits: number) => Number(n.toFixed(digits))

/** Medio paso de lo que muestra el tablero: 21 → ±0.5; 20.6 → ±0.05 */
const halfStep = (n: number) => (Number.isInteger(n) ? 0.5 : 0.05)

/** Lo más que puede fallar D ÷ M por el redondeo de los dos números */
function errorOf(miles: number, mpg: number): number {
  return halfStep(miles) / mpg + (miles * halfStep(mpg)) / (mpg * mpg)
}

export function startReading(values: TripMeterValues): MeterReading | null {
  const { startMiles: miles, startMpg: mpg } = values
  if (miles === null) return null
  if (miles === 0) return { miles: 0, mpg: null }
  return mpg === null ? null : { miles, mpg }
}

export function endReading(values: TripMeterValues): MeterReading | null {
  const { endMiles: miles, endMpg: mpg } = values
  return miles === null || mpg === null ? null : { miles, mpg }
}

/** Millas y galones según el Trip (solo si las lecturas cuadran) */
export function measureTrip(values: TripMeterValues): TripMeasure {
  const start = startReading(values)
  const end = endReading(values)
  if (!start && !end) return { status: 'none' }
  if (!end) return { status: 'start' }
  if (!start) return { status: 'end' }

  const miles = end.miles - start.miles
  const startGallons = start.mpg === null ? 0 : start.miles / start.mpg
  const gallons = end.miles / end.mpg! - startGallons
  if (miles <= 0 || miles > DAY_MILES_MAX || gallons <= 0) return { status: 'mismatch' }
  const mpg = miles / gallons
  if (mpg < MPG_MIN || mpg > MPG_MAX) return { status: 'mismatch' }

  const error = errorOf(end.miles, end.mpg!) + (start.mpg === null ? 0 : errorOf(start.miles, start.mpg))
  if (error > Math.max(gallons * MAX_ERROR_SHARE, MAX_ERROR_GALLONS)) return { status: 'imprecise' }
  return { status: 'ok', miles: round(miles, 1), gallons: round(gallons, 3), mpg: round(mpg, 1) }
}

function numberIn(value: unknown, min: number, max: number): number | null {
  const n = typeof value === 'string' && value.trim() !== '' ? Number(value.trim().replace(',', '.')) : value
  return typeof n === 'number' && Number.isFinite(n) && n >= min && n <= max ? round(n, 1) : null
}

const MILES_ERROR = 'Revisa la distancia del Trip'
const MPG_ERROR = `El promedio debe estar entre ${METER_LIMITS.mpgMin} y ${METER_LIMITS.mpgMax} mpg`

/**
 * Una lectura que llega a la API: { miles, mpg }, o null para borrarla. Al
 * empezar, 0 millas = lo puso en cero (sin promedio).
 */
function parseReading(value: unknown, atStart: boolean): Result<MeterReading | null> {
  if (value === null) return { ok: true, value: null }
  if (typeof value !== 'object' || Array.isArray(value)) return { ok: false, error: MILES_ERROR }
  const raw = value as Record<string, unknown>
  const miles = numberIn(raw.miles, 0, METER_LIMITS.miles)
  if (miles === null || (miles === 0 && !atStart)) return { ok: false, error: MILES_ERROR }
  if (miles === 0) return { ok: true, value: { miles: 0, mpg: null } }
  const mpg = numberIn(raw.mpg, METER_LIMITS.mpgMin, METER_LIMITS.mpgMax)
  if (mpg === null) return { ok: false, error: MPG_ERROR }
  return { ok: true, value: { miles, mpg } }
}

/** { start?, end? }: solo devuelve las lecturas que vienen (null = borrarla) */
export function parseMeterInput(body: Record<string, unknown>): Result<Partial<TripMeterValues>> {
  const data: Partial<TripMeterValues> = {}
  if (body.start !== undefined) {
    const start = parseReading(body.start, true)
    if (!start.ok) return start
    data.startMiles = start.value?.miles ?? null
    data.startMpg = start.value?.mpg ?? null
  }
  if (body.end !== undefined) {
    const end = parseReading(body.end, false)
    if (!end.ok) return end
    data.endMiles = end.value?.miles ?? null
    data.endMpg = end.value?.mpg ?? null
  }
  return { ok: true, value: data }
}
