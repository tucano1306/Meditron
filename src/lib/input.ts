// Validación de los datos que llegan a las APIs: tipos, largos y rangos.
// Nada llega a la base de datos sin pasar por aquí o por un validador propio
// (company-input, payment-store).

import { PAY_DETAIL_LIMITS, round2 } from './job-pay'

export type Result<T> = { ok: true; value: T } | { ok: false; error: string }

/** "El vehículo" → "Revisa el vehículo" (sirve para cualquier género) */
export function invalid(label: string): string {
  return `Revisa ${label.charAt(0).toLowerCase()}${label.slice(1)}`
}

const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/
const EMAIL = /^[^\s@,;<>()"]+@[^\s@,;<>()"]+\.[^\s@,;<>()"]+$/

export const MAX_MONEY = 1_000_000

/** Largos máximos de los textos libres de un trabajo */
export const TEXT_LIMITS = {
  jobNumber: 50,
  vehicle: 50,
  serviceType: 60,
  observation: 1000,
  correctionNote: 500,
} as const

export const PASSWORD_MIN = 8
export const PASSWORD_MAX = 128

/**
 * Texto opcional: undefined = no viene (no se toca), null o vacío = borrarlo.
 * Rechaza lo que no sea texto (objetos, listas) y lo que pase del largo.
 */
export function optionalText(value: unknown, label: string, max: number): Result<string | null | undefined> {
  if (value === undefined) return { ok: true, value: undefined }
  if (value === null) return { ok: true, value: null }
  // Un número de trabajo puede llegar como número
  const raw = typeof value === 'number' && Number.isFinite(value) ? String(value) : value
  if (typeof raw !== 'string') return { ok: false, error: invalid(label) }
  const trimmed = raw.trim()
  if (trimmed.length > max) return { ok: false, error: `${label}: máximo ${max} caracteres` }
  return { ok: true, value: trimmed || null }
}

/** Monto opcional en dólares (0 a MAX_MONEY); acepta número o texto numérico */
export function optionalMoney(value: unknown, label: string): Result<number | null | undefined> {
  if (value === undefined) return { ok: true, value: undefined }
  if (value === null || value === '') return { ok: true, value: null }
  const n = typeof value === 'string' ? Number(value) : value
  if (typeof n !== 'number' || !Number.isFinite(n) || n < 0 || n > MAX_MONEY) return { ok: false, error: invalid(label) }
  return { ok: true, value: Math.round(n * 100) / 100 }
}

/** Entero dentro de un rango (acepta número o texto numérico) */
export function intInRange(value: unknown, min: number, max: number): number | null {
  const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value
  return typeof n === 'number' && Number.isInteger(n) && n >= min && n <= max ? n : null
}

export function isDateKey(value: unknown): value is string {
  return typeof value === 'string' && DATE_KEY.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`))
}

/** Correo en minúsculas y sin espacios, o null si no es válido */
export function normalizeEmail(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const email = value.trim().toLowerCase()
  return email.length <= 254 && EMAIL.test(email) ? email : null
}

export function passwordError(value: unknown): string | null {
  if (typeof value !== 'string') return 'Contraseña inválida'
  if (value.length < PASSWORD_MIN) return `La contraseña debe tener al menos ${PASSWORD_MIN} caracteres`
  if (value.length > PASSWORD_MAX) return `La contraseña puede tener hasta ${PASSWORD_MAX} caracteres`
  return null
}

/** Largo máximo de la dirección de recogida o destino de un viaje */
export const TRIP_PLACE_MAX = 200
/** Distancia máxima de un viaje en millas y tiempo máximo en minutos (48 h) */
export const TRIP_MILES_MAX = 3000
export const TRIP_MINUTES_MAX = 48 * 60

/** Número opcional dentro de un rango; undefined = no viene, null o vacío = borrarlo */
function optionalNumber(value: unknown, min: number, max: number): Result<number | null | undefined> {
  if (value === undefined) return { ok: true, value: undefined }
  if (value === null || value === '') return { ok: true, value: null }
  const n = typeof value === 'string' ? Number(value.trim().replace(',', '.')) : value
  if (typeof n !== 'number' || !Number.isFinite(n) || n < min || n > max) return { ok: false, error: '' }
  return { ok: true, value: n }
}

export interface TripFieldValues {
  tripFrom?: string | null
  tripTo?: string | null
  tripMiles?: number | null
  tripMinutes?: number | null
  /** Las millas y el tiempo son de ida y vuelta */
  tripRoundTrip?: boolean
}

/**
 * Ruta del viaje de un trabajo: recogida (A), destino (B), millas, minutos y
 * si es de ida y vuelta. Solo devuelve los que vienen en el body.
 */
export function parseTripFields(body: Record<string, unknown>): Result<TripFieldValues> {
  const value: TripFieldValues = {}
  if (body.tripRoundTrip !== undefined) {
    if (typeof body.tripRoundTrip !== 'boolean') return { ok: false, error: 'Elige si el viaje es de ida y vuelta' }
    value.tripRoundTrip = body.tripRoundTrip
  }
  const from = optionalText(body.tripFrom, 'El punto de recogida', TRIP_PLACE_MAX)
  if (!from.ok) return from
  if (from.value !== undefined) value.tripFrom = from.value
  const to = optionalText(body.tripTo, 'El destino', TRIP_PLACE_MAX)
  if (!to.ok) return to
  if (to.value !== undefined) value.tripTo = to.value
  const miles = optionalNumber(body.tripMiles, 0, TRIP_MILES_MAX)
  if (!miles.ok) return { ok: false, error: `Las millas deben estar entre 0 y ${TRIP_MILES_MAX}` }
  if (miles.value !== undefined) value.tripMiles = miles.value === null ? null : Math.round(miles.value * 10) / 10
  const minutes = optionalNumber(body.tripMinutes, 0, TRIP_MINUTES_MAX)
  if (!minutes.ok || (typeof minutes.value === 'number' && !Number.isInteger(minutes.value))) {
    return { ok: false, error: 'Revisa el tiempo del viaje' }
  }
  if (minutes.value !== undefined) value.tripMinutes = minutes.value
  return { ok: true, value }
}

export interface PayExtraValues {
  driveHours?: number
  drivePay?: number
  gratuity?: number
  guaranteePay?: number
}

/**
 * Driving time (horas y monto) y propina que paga la compañía en un trabajo
 * Por Hora. Solo devuelve los que vienen en el body; vacío = 0.
 */
export function parsePayExtras(body: Record<string, unknown>): Result<PayExtraValues> {
  const value: PayExtraValues = {}
  const hours = optionalNumber(body.driveHours, 0, PAY_DETAIL_LIMITS.driveHours)
  if (!hours.ok) return { ok: false, error: `Las horas de manejo deben estar entre 0 y ${PAY_DETAIL_LIMITS.driveHours}` }
  if (hours.value !== undefined) value.driveHours = round2(hours.value ?? 0)
  const drive = optionalMoney(body.drivePay, 'El pago del driving time')
  if (!drive.ok) return drive
  if (drive.value !== undefined) value.drivePay = drive.value ?? 0
  const gratuity = optionalMoney(body.gratuity, 'La propina de la compañía')
  if (!gratuity.ok) return gratuity
  if (gratuity.value !== undefined) value.gratuity = gratuity.value ?? 0
  const guarantee = optionalMoney(body.guaranteePay, 'La garantía de horas')
  if (!guarantee.ok) return guarantee
  if (guarantee.value !== undefined) value.guaranteePay = guarantee.value ?? 0
  return { ok: true, value }
}

/**
 * Campos de texto de un trabajo por hora (número, vehículo, servicio, nota).
 * Solo devuelve los que vienen en el body.
 */
export function parseEntryTexts(body: Record<string, unknown>): Result<{
  jobNumber?: string | null
  vehicle?: string | null
  serviceType?: string | null
  observation?: string | null
}> {
  const fields = [
    ['jobNumber', 'El número de trabajo'],
    ['vehicle', 'El vehículo'],
    ['serviceType', 'El tipo de servicio'],
    ['observation', 'La nota'],
  ] as const
  const value: Record<string, string | null> = {}
  for (const [key, label] of fields) {
    const parsed = optionalText(body[key], label, TEXT_LIMITS[key])
    if (!parsed.ok) return parsed
    if (parsed.value !== undefined) value[key] = parsed.value
  }
  return { ok: true, value }
}
