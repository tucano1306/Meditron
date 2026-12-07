// Los vehículos del usuario: marca, modelo, año, chapa y los galones que le
// caben al tanque (los usa la gasolina por trabajo). Puede tener varios; uno
// está en uso, y un trabajo se hizo con el que estaba en uso cuando empezó.
// Lo comparten el servidor y la app.

import { FUEL_LIMITS } from './fuel'
import { floridaWallTimeToUTC, getFloridaDateComponents, getFloridaDateString } from './utils'
import { isDateKey } from './input'
import { formatKeyShort } from './report-format'

export const VEHICLE_LIMITS = {
  make: 40,
  model: 40,
  plate: 12,
  yearMin: 1950,
  /** Vehículos por cuenta */
  max: 20,
} as const

export interface Vehicle {
  make: string | null
  model: string | null
  year: number | null
  plate: string | null
  tankGallons: number | null
}

export const EMPTY_VEHICLE: Vehicle = { make: null, model: null, year: null, plate: null, tankGallons: null }

/** Un vehículo de la lista del usuario */
export interface VehicleItem extends Vehicle {
  id: string
  /** Ya no lo usa (sus tickets y tanques siguen) */
  archived: boolean
  /** Tickets de gasolina anotados para él */
  tickets: number
  /** Lo más que se le ha echado de una vez (para avisar si el tamaño del tanque no cuadra) */
  largestFill: number | null
}

/** Desde cuándo (ms) se usa un vehículo; la lista va en orden */
export interface VehicleUseSpan {
  vehicleId: string
  from: number
}

export interface VehicleList {
  vehicles: VehicleItem[]
  /** El que está en uso (null si no tiene) */
  currentId: string | null
  /** Desde cuándo usa el que está en uso (null: desde siempre) */
  currentSince: number | null
  uses: VehicleUseSpan[]
}

/** El vehículo en uso en un instante: el último que empezó a usarse antes; antes del primero, el primero */
export function vehicleAt(uses: readonly VehicleUseSpan[], at: number): string | null {
  if (uses.length === 0) return null
  let id = uses[0].vehicleId
  for (const use of uses) {
    if (use.from > at) break
    id = use.vehicleId
  }
  return id
}

/** Instante de un día y hora de Florida; sin hora, el comienzo del día */
export function wallInstant(date: string, time: string | null): number {
  const [y, m, d] = date.split('-').map(Number)
  const [h, min] = (time ?? '00:00').split(':').map(Number)
  return floridaWallTimeToUTC(y, m, d, h, min).getTime()
}

/** Día (YYYY-MM-DD) y hora (HH:MM) de Florida de un instante */
export function wallOf(at: number): { date: string; time: string } {
  const c = getFloridaDateComponents(new Date(at))
  const two = (n: number) => String(n).padStart(2, '0')
  return { date: `${c.year}-${two(c.month)}-${two(c.day)}`, time: `${two(c.hour)}:${two(c.minute)}` }
}

/** "sáb 5 dic, 2:30 PM" */
export function sinceLabel(at: number): string {
  const { date, time } = wallOf(at)
  const [h, m] = time.split(':').map(Number)
  return `${formatKeyShort(date)}, ${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`
}

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/

/** Desde cuándo usa un vehículo: { date, time? } de Florida, no en el futuro */
export function parseSince(value: unknown): Result<number> {
  const since = value as { date?: unknown; time?: unknown } | null
  if (!since || typeof since !== 'object' || !isDateKey(since.date)) return { ok: false, error: 'Elige desde qué día lo usas' }
  if (since.date > getFloridaDateString()) return { ok: false, error: 'El día no puede ser en el futuro' }
  const time = since.time === undefined || since.time === null || since.time === '' ? null : since.time
  if (time !== null && (typeof time !== 'string' || !TIME.test(time))) return { ok: false, error: 'Revisa la hora' }
  const at = wallInstant(since.date, time)
  // Unos minutos de margen por el reloj del teléfono
  if (at > Date.now() + 5 * 60_000) return { ok: false, error: 'La hora no puede ser en el futuro' }
  return { ok: true, value: at }
}

/** "Chevrolet Suburban 2021" (null si no tiene marca ni modelo) */
export function vehicleName(vehicle: Vehicle | null): string | null {
  if (!vehicle) return null
  const name = [vehicle.make, vehicle.model, vehicle.year].filter(Boolean).join(' ')
  return name || null
}

/** El año más nuevo que se acepta (los modelos salen un año antes) */
export function maxVehicleYear(): number {
  return new Date().getFullYear() + 1
}

const PLATE = /^[A-Z0-9][A-Z0-9 -]*$/

type Result<T> = { ok: true; value: T } | { ok: false; error: string }

function textOf(value: unknown, label: string, max: number, required: boolean): Result<string | null> {
  if (value === undefined || value === null || (typeof value === 'string' && value.trim() === '')) {
    return required ? { ok: false, error: `Escribe ${label}` } : { ok: true, value: null }
  }
  if (typeof value !== 'string') return { ok: false, error: `Revisa ${label}` }
  const text = value.replaceAll(/\s+/g, ' ').trim()
  if (text.length > max) return { ok: false, error: `${label[0].toUpperCase()}${label.slice(1)}: máximo ${max} caracteres` }
  return { ok: true, value: text }
}

/** Valida el vehículo que llega del formulario: marca, modelo y tanque son obligatorios */
export function parseVehicleInput(body: Record<string, unknown>): Result<Vehicle> {
  const make = textOf(body.make, 'la marca', VEHICLE_LIMITS.make, true)
  if (!make.ok) return make
  const model = textOf(body.model, 'el modelo', VEHICLE_LIMITS.model, true)
  if (!model.ok) return model

  let year: number | null = null
  if (body.year !== undefined && body.year !== null && body.year !== '') {
    const n = typeof body.year === 'string' ? Number(body.year) : body.year
    if (typeof n !== 'number' || !Number.isInteger(n) || n < VEHICLE_LIMITS.yearMin || n > maxVehicleYear()) return { ok: false, error: 'Revisa el año' }
    year = n
  }

  const plateText = textOf(body.plate, 'la chapa', VEHICLE_LIMITS.plate, false)
  if (!plateText.ok) return plateText
  const plate = plateText.value?.toUpperCase() ?? null
  if (plate !== null && !PLATE.test(plate)) return { ok: false, error: 'La chapa solo lleva letras, números y guiones' }

  const tank = typeof body.tankGallons === 'string' ? Number(body.tankGallons) : body.tankGallons
  if (typeof tank !== 'number' || !Number.isFinite(tank) || tank < FUEL_LIMITS.tankMin || tank > FUEL_LIMITS.tankMax) {
    return { ok: false, error: `Los galones del tanque van de ${FUEL_LIMITS.tankMin} a ${FUEL_LIMITS.tankMax}` }
  }

  return { ok: true, value: { make: make.value, model: model.value, year, plate, tankGallons: Math.round(tank * 10) / 10 } }
}
