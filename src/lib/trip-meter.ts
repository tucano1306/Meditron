// Trip del tablero de un trabajo (opcional): la distancia y el promedio (mpg)
// que marca el carro al empezar y al terminar. Con las dos lecturas se sabe
// cuántas millas se manejaron y cuántos galones se gastaron en ese trabajo:
//   - Trip en cero al empezar: millas = D, galones = D ÷ mpg
//   - Sin ponerlo en cero: millas = D2 − D1, galones = D2 ÷ M2 − D1 ÷ M1
// No cambia lo que costó la gasolina (eso lo dicen los tickets): solo reparte
// mejor el tanque entre sus trabajos. Si falta una lectura, no cuadra o el
// redondeo del tablero la hace imprecisa, el trabajo se reparte como siempre.
// Sin dependencias del servidor: lo usan la API y la app.

import type { Result } from './input'

/** Lo que puede marcar el Trip: distancia (mi) y promedio (mpg) */
export const METER_LIMITS = { miles: 999_999.9, mpgMin: 1, mpgMax: 99.9 } as const
/** Millas de un trabajo medido (como la ruta del viaje) */
const JOB_MILES_MAX = 3000
/** mpg posible de un trabajo: fuera de esto la lectura no cuadra */
const JOB_MPG_MIN = 3
const JOB_MPG_MAX = 100
/** Lo más que puede fallar la cuenta por el redondeo del tablero (10 %, o 0.05 gal en trabajos muy cortos) */
const MAX_ERROR_SHARE = 0.1
const MAX_ERROR_GALLONS = 0.05

/** Las cuatro lecturas como se guardan (al empezar, 0 millas = lo puso en cero) */
export interface TripMeterValues {
  meterStartMiles: number | null
  meterStartMpg: number | null
  meterEndMiles: number | null
  meterEndMpg: number | null
}

export const EMPTY_METER: TripMeterValues = { meterStartMiles: null, meterStartMpg: null, meterEndMiles: null, meterEndMpg: null }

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
  /** No cuadra (se puso en cero a medio trabajo, o un número mal escrito) */
  | { status: 'mismatch' }
  /** El Trip llevaba muchas millas: el redondeo del tablero da un error muy grande */
  | { status: 'imprecise' }

const round = (n: number, digits: number) => Number(n.toFixed(digits))

/** Medio paso de lo que muestra el tablero: 21 → ±0.5; 20.6 → ±0.05 */
const halfStep = (n: number) => (Number.isInteger(n) ? 0.5 : 0.05)

/** Lo más que puede fallar D ÷ M por el redondeo de los dos números */
function errorOf(miles: number, mpg: number): number {
  return halfStep(miles) / mpg + (miles * halfStep(mpg)) / (mpg * mpg)
}

export function startReading(values: TripMeterValues): MeterReading | null {
  const { meterStartMiles: miles, meterStartMpg: mpg } = values
  if (miles === null) return null
  if (miles === 0) return { miles: 0, mpg: null }
  return mpg === null ? null : { miles, mpg }
}

export function endReading(values: TripMeterValues): MeterReading | null {
  const { meterEndMiles: miles, meterEndMpg: mpg } = values
  return miles === null || mpg === null ? null : { miles, mpg }
}

/** Millas y galones del trabajo según el Trip (solo si las lecturas cuadran) */
export function measureTrip(values: TripMeterValues): TripMeasure {
  const start = startReading(values)
  const end = endReading(values)
  if (!start && !end) return { status: 'none' }
  if (!end) return { status: 'start' }
  if (!start) return { status: 'end' }

  const miles = end.miles - start.miles
  const startGallons = start.mpg === null ? 0 : start.miles / start.mpg
  const gallons = end.miles / end.mpg! - startGallons
  if (miles <= 0 || miles > JOB_MILES_MAX || gallons <= 0) return { status: 'mismatch' }
  const mpg = miles / gallons
  if (mpg < JOB_MPG_MIN || mpg > JOB_MPG_MAX) return { status: 'mismatch' }

  const error = errorOf(end.miles, end.mpg!) + (start.mpg === null ? 0 : errorOf(start.miles, start.mpg))
  if (error > Math.max(gallons * MAX_ERROR_SHARE, MAX_ERROR_GALLONS)) return { status: 'imprecise' }
  return { status: 'ok', miles: round(miles, 1), gallons: round(gallons, 3), mpg: round(mpg, 1) }
}

/** Millas y galones medidos, o null si el trabajo no tiene una medida que sirva */
export function meteredTrip(values: TripMeterValues): { miles: number; gallons: number } | null {
  const measure = measureTrip(values)
  return measure.status === 'ok' ? { miles: measure.miles, gallons: measure.gallons } : null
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

/**
 * `meter` de un trabajo: { start?, end? }. Solo devuelve las lecturas que vienen
 * (null = borrarla).
 */
export function parseMeterInput(value: unknown): Result<Partial<TripMeterValues>> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return { ok: false, error: 'Datos del Trip inválidos' }
  const body = value as Record<string, unknown>
  const data: Partial<TripMeterValues> = {}
  if (body.start !== undefined) {
    const start = parseReading(body.start, true)
    if (!start.ok) return start
    data.meterStartMiles = start.value?.miles ?? null
    data.meterStartMpg = start.value?.mpg ?? null
  }
  if (body.end !== undefined) {
    const end = parseReading(body.end, false)
    if (!end.ok) return end
    data.meterEndMiles = end.value?.miles ?? null
    data.meterEndMpg = end.value?.mpg ?? null
  }
  return { ok: true, value: data }
}
