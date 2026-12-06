// El vehículo del usuario: marca, modelo, año, chapa y los galones que le caben
// al tanque (los usa la gasolina por trabajo). Lo comparten el servidor y la app.

import { FUEL_LIMITS } from './fuel'

export const VEHICLE_LIMITS = {
  make: 40,
  model: 40,
  plate: 12,
  yearMin: 1950,
} as const

export interface Vehicle {
  make: string | null
  model: string | null
  year: number | null
  plate: string | null
  tankGallons: number | null
}

export const EMPTY_VEHICLE: Vehicle = { make: null, model: null, year: null, plate: null, tankGallons: null }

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
