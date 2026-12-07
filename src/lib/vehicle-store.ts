// Servidor de los vehículos del usuario: la lista, cuál está en uso desde
// cuándo, registrar, editar, cambiar el que se usa y quitarlos. Solo servidor.

import { prisma } from './prisma'
import { sinceLabel, type Vehicle, type VehicleItem, type VehicleList, type VehicleUseSpan } from './vehicle'

type Result<T> = { ok: true; value: T } | { ok: false; error: string }

/** El primer vehículo se usa desde siempre: los trabajos de antes también son suyos */
const ALWAYS = new Date(0)

const vehicleSelect = { id: true, make: true, model: true, year: true, plate: true, tankGallons: true, archived: true, createdAt: true } as const

/** Los vehículos (los más viejos primero) y desde cuándo se usó cada uno, en orden */
async function fleetRows(userId: string) {
  const [vehicles, uses] = await Promise.all([
    prisma.vehicle.findMany({ where: { userId }, select: vehicleSelect, orderBy: { createdAt: 'asc' } }),
    prisma.vehicleUse.findMany({ where: { userId }, select: { id: true, vehicleId: true, from: true }, orderBy: [{ from: 'asc' }, { createdAt: 'asc' }] }),
  ])
  return { vehicles, uses }
}

/**
 * Los cambios de vehículo en orden. Sin ninguno anotado (no debería pasar), el
 * primer vehículo va desde siempre.
 */
export function timelineOf(vehicles: readonly { id: string; archived: boolean }[], uses: readonly { vehicleId: string; from: Date }[]): VehicleUseSpan[] {
  if (uses.length > 0) return uses.map(use => ({ vehicleId: use.vehicleId, from: use.from.getTime() }))
  const first = vehicles.find(v => !v.archived) ?? vehicles[0]
  return first ? [{ vehicleId: first.id, from: ALWAYS.getTime() }] : []
}

/** Los vehículos que tiene y cuál usa (de los usados, el último) */
export async function vehicleFleet(userId: string) {
  const { vehicles, uses } = await fleetRows(userId)
  const timeline = timelineOf(vehicles, uses)
  const last = uses[uses.length - 1]
  return {
    vehicles,
    uses: timeline,
    currentId: timeline.length > 0 ? timeline[timeline.length - 1].vehicleId : null,
    /** El cambio al que está en uso (null si va desde siempre) */
    currentUse: last && last.from.getTime() > ALWAYS.getTime() ? last : null,
  }
}

/** La lista para la app: cada vehículo con sus tickets, el que está en uso y desde cuándo */
export async function vehicleList(userId: string): Promise<VehicleList> {
  const [fleet, fills] = await Promise.all([
    vehicleFleet(userId),
    prisma.fuelExpense.groupBy({ by: ['vehicleId'], where: { userId, vehicleId: { not: null } }, _count: { _all: true }, _max: { gallons: true } }),
  ])
  const byVehicle = new Map(fills.map(f => [f.vehicleId, f]))
  const vehicles: VehicleItem[] = fleet.vehicles.map(v => ({
    id: v.id,
    make: v.make,
    model: v.model,
    year: v.year,
    plate: v.plate,
    tankGallons: v.tankGallons,
    archived: v.archived,
    tickets: byVehicle.get(v.id)?._count._all ?? 0,
    largestFill: byVehicle.get(v.id)?._max.gallons ?? null,
  }))
  return { vehicles, currentId: fleet.currentId, currentSince: fleet.currentUse?.from.getTime() ?? null, uses: fleet.uses }
}

/** El vehículo en uso (null si no tiene) */
export async function getVehicle(userId: string): Promise<(Vehicle & { id: string }) | null> {
  const { vehicles, currentId } = await vehicleFleet(userId)
  const current = vehicles.find(v => v.id === currentId)
  if (!current) return null
  const { id, make, model, year, plate, tankGallons } = current
  return { id, make, model, year, plate, tankGallons }
}

/**
 * Registra un vehículo. El primero se usa desde siempre (y se queda con los
 * tickets que no tenían vehículo). Los demás, desde `since` (ms), o ninguno si
 * aún no lo usa.
 */
export async function createVehicle(userId: string, vehicle: Vehicle, since: number | null): Promise<Result<string>> {
  const fleet = await vehicleFleet(userId)
  const first = fleet.vehicles.length === 0
  if (!first && since !== null) {
    const latest = fleet.uses[fleet.uses.length - 1]
    if (latest && since <= latest.from) return { ok: false, error: sinceTooEarly(latest.from) }
  }
  const id = await prisma.$transaction(async tx => {
    const created = await tx.vehicle.create({ data: { ...vehicle, userId }, select: { id: true } })
    if (first) {
      await tx.vehicleUse.create({ data: { userId, vehicleId: created.id, from: ALWAYS } })
      await tx.fuelExpense.updateMany({ where: { userId, vehicleId: null }, data: { vehicleId: created.id } })
    } else if (since !== null) {
      await tx.vehicleUse.create({ data: { userId, vehicleId: created.id, from: new Date(since) } })
    }
    return created.id
  })
  return { ok: true, value: id }
}

function sinceTooEarly(from: number): string {
  return `Desde el ${sinceLabel(from)} ya usabas otro vehículo: elige un momento después.`
}

/** Corrige los datos de un vehículo suyo */
export async function updateVehicle(userId: string, id: string, vehicle: Vehicle): Promise<boolean> {
  const result = await prisma.vehicle.updateMany({ where: { id, userId }, data: vehicle })
  return result.count > 0
}

/** Empieza a usar otro de sus vehículos desde `since` (si ya no lo usaba, vuelve a la lista) */
export async function switchVehicle(userId: string, id: string, since: number): Promise<Result<null>> {
  const fleet = await vehicleFleet(userId)
  if (!fleet.vehicles.some(v => v.id === id)) return { ok: false, error: 'Vehículo no encontrado' }
  if (fleet.currentId === id) return { ok: false, error: 'Ya es el vehículo que usas' }
  const latest = fleet.uses[fleet.uses.length - 1]
  if (latest && since <= latest.from) return { ok: false, error: sinceTooEarly(latest.from) }
  await prisma.$transaction([
    prisma.vehicleUse.create({ data: { userId, vehicleId: id, from: new Date(since) } }),
    prisma.vehicle.updateMany({ where: { id, userId }, data: { archived: false } }),
  ])
  return { ok: true, value: null }
}

/** Corrige desde cuándo usa el vehículo que está en uso (entre el cambio anterior y ahora) */
export async function setCurrentSince(userId: string, id: string, since: number): Promise<Result<null>> {
  const { vehicles, uses } = await fleetRows(userId)
  const last = uses[uses.length - 1]
  if (!vehicles.some(v => v.id === id) || !last || last.vehicleId !== id || last.from.getTime() <= ALWAYS.getTime()) {
    return { ok: false, error: 'Ese vehículo no se puede cambiar de fecha' }
  }
  const before = uses[uses.length - 2]
  if (before && since <= before.from.getTime()) return { ok: false, error: sinceTooEarly(before.from.getTime()) }
  await prisma.vehicleUse.update({ where: { id: last.id }, data: { from: new Date(since) } })
  return { ok: true, value: null }
}

/** Ya no lo usa (o vuelve a la lista). El que está en uso no se quita */
export async function setArchived(userId: string, id: string, archived: boolean): Promise<Result<null>> {
  const fleet = await vehicleFleet(userId)
  if (!fleet.vehicles.some(v => v.id === id)) return { ok: false, error: 'Vehículo no encontrado' }
  if (archived && fleet.currentId === id) return { ok: false, error: 'Es el vehículo que usas: primero cambia a otro' }
  await prisma.vehicle.updateMany({ where: { id, userId }, data: { archived } })
  return { ok: true, value: null }
}

/**
 * Borra un vehículo registrado por error: solo si no es el que usa y no tiene
 * tickets. Los trabajos del tiempo en que estuvo en uso pasan al vehículo de antes.
 */
export async function deleteVehicle(userId: string, id: string): Promise<Result<null>> {
  const fleet = await vehicleFleet(userId)
  if (!fleet.vehicles.some(v => v.id === id)) return { ok: false, error: 'Vehículo no encontrado' }
  if (fleet.currentId === id) return { ok: false, error: 'Es el vehículo que usas: primero cambia a otro' }
  if (await prisma.fuelExpense.count({ where: { userId, vehicleId: id } }) > 0) {
    return { ok: false, error: 'Tiene tickets de gasolina: márcalo como que ya no lo usas' }
  }
  await prisma.vehicle.deleteMany({ where: { id, userId } })
  return { ok: true, value: null }
}

/** Guarda el vehículo en uso (o registra el primero) */
export async function saveVehicle(userId: string, vehicle: Vehicle): Promise<Vehicle> {
  const current = await getVehicle(userId)
  if (current) await updateVehicle(userId, current.id, vehicle)
  else await createVehicle(userId, vehicle, null)
  return vehicle
}

/**
 * Solo los galones del tanque (se puede anotar al echar gasolina, sin lo demás):
 * de ese vehículo, del que está en uso o, sin ninguno, de uno nuevo.
 */
export async function saveTankGallons(userId: string, vehicleId: string | null, tankGallons: number | null): Promise<boolean> {
  const id = vehicleId ?? (await getVehicle(userId))?.id ?? null
  if (id) return updateVehicleTank(userId, id, tankGallons)
  const created = await createVehicle(userId, { make: null, model: null, year: null, plate: null, tankGallons }, null)
  return created.ok
}

async function updateVehicleTank(userId: string, id: string, tankGallons: number | null): Promise<boolean> {
  const result = await prisma.vehicle.updateMany({ where: { id, userId }, data: { tankGallons } })
  return result.count > 0
}

/** ¿Es un vehículo suyo? */
export async function ownsVehicle(userId: string, id: string): Promise<boolean> {
  return await prisma.vehicle.count({ where: { id, userId } }) > 0
}
