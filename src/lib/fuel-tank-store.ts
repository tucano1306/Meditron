// Servidor de la gasolina por trabajo: lee los tickets y los trabajos hechos
// con los vehículos del usuario y arma los tanques de cada vehículo (ver
// fuel-tanks.ts). Un ticket es del vehículo al que se le echó; un trabajo, del
// que estaba en uso cuando empezó. Solo servidor.

import { prisma } from './prisma'
import { dateKeyToUTC, toDateKey } from './companies'
import { getFloridaDateString } from './utils'
import type { TankInfo } from './fuel'
import { vehicleAt, vehicleName, wallInstant, type VehicleUseSpan } from './vehicle'
import { saveTankGallons, vehicleFleet } from './vehicle-store'
import { paymentEarnedSelect, paymentJobEarned, paymentJobFuelBack, shiftsEarned, shiftTip } from './earnings-store'
import { COUNTED_JOBS } from './payment-store'
import { dayGallonsBetween, getDayMeter, previousEndReading } from './day-meter-store'
import { measureTrip, type DayMeterSummary } from './trip-meter'
import {
  buildTankCycles, fillInstant, ticketGallons, withDayMeters,
  type JobFuel, type JobFuelResult, type TankCycle, type TankJob, type TankTicket, type TankVehicle, type VehicleSource,
} from './fuel-tanks'

const ticketSelect = { id: true, date: true, time: true, total: true, gallons: true, pricePerGallon: true, fullTank: true, tankLevel: true, createdAt: true, vehicleId: true } as const

type TicketRow = {
  id: string
  date: Date
  time: string | null
  total: number
  gallons: number | null
  pricePerGallon: number | null
  fullTank: boolean
  tankLevel: number | null
  createdAt: Date
  vehicleId: string | null
}

/** El vehículo de unos tickets o trabajos (null: el usuario no tiene vehículos registrados) */
type VehicleKey = string | null

/** Los vehículos del usuario para la gasolina: su tanque, su nombre y cuándo se usó cada uno */
interface Fleet {
  info: Map<string, { capacity: number | null; vehicle: TankVehicle }>
  uses: VehicleUseSpan[]
  currentId: string | null
}

async function fleetOf(userId: string): Promise<Fleet> {
  const { vehicles, uses, currentId } = await vehicleFleet(userId)
  return {
    info: new Map(vehicles.map(v => [v.id, { capacity: v.tankGallons, vehicle: { id: v.id, name: vehicleName(v) } }])),
    uses,
    currentId,
  }
}

const capacityOf = (fleet: Fleet, key: VehicleKey) => (key === null ? null : fleet.info.get(key)?.capacity ?? null)

/** De qué vehículo es un ticket: al que se le echó o, si no se sabe, el que estaba en uso a esa hora */
function ticketKey(fleet: Fleet, row: TicketRow): VehicleKey {
  if (row.vehicleId && fleet.info.has(row.vehicleId)) return row.vehicleId
  return vehicleAt(fleet.uses, fillInstant(toDateKey(row.date), row.time))
}

/** Todos los tickets del usuario hasta `until` (lo que costó la gasolina depende de todo lo echado), por vehículo */
async function ticketsByVehicle(userId: string, fleet: Fleet, until: string): Promise<Map<VehicleKey, TankTicket[]>> {
  const rows = await prisma.fuelExpense.findMany({ where: { userId, date: { lte: dateKeyToUTC(until) } }, select: ticketSelect })
  const groups = new Map<VehicleKey, TicketRow[]>()
  for (const row of rows) {
    const key = ticketKey(fleet, row)
    groups.set(key, [...(groups.get(key) ?? []), row])
  }
  return new Map([...groups].map(([key, list]) => [key, toTickets(list)]))
}

/** Los trabajos de cada vehículo: el que estaba en uso cuando empezó cada uno */
function jobsByVehicle(fleet: Fleet, jobs: readonly TankJob[]): Map<VehicleKey, TankJob[]> {
  const groups = new Map<VehicleKey, TankJob[]>()
  for (const job of jobs) {
    const key = vehicleAt(fleet.uses, job.at)
    groups.set(key, [...(groups.get(key) ?? []), job])
  }
  return groups
}

/** ¿Se usó el vehículo en algún momento desde `at`? (sin vehículos registrados, siempre) */
function usedSince(fleet: Fleet, key: VehicleKey, at: number): boolean {
  if (key === null) return true
  return fleet.uses.some((use, i) => use.vehicleId === key && (fleet.uses[i + 1]?.from ?? Infinity) > at)
}

/** Cuándo se dejó de usar un vehículo que ya no está en uso (null si está en uso o nunca se usó) */
function endOf(fleet: Fleet, key: VehicleKey): number | null {
  if (key === null || key === fleet.currentId) return null
  for (let i = fleet.uses.length - 1; i >= 0; i--) {
    if (fleet.uses[i].vehicleId === key) return fleet.uses[i + 1]?.from ?? null
  }
  return null
}

/** El tanque con su vehículo y, si es el último de uno que ya no se usa, cuándo se dejó */
function withVehicle(cycle: TankCycle, key: VehicleKey, fleet: Fleet): TankCycle {
  return {
    ...cycle,
    vehicle: key === null ? null : fleet.info.get(key)?.vehicle ?? null,
    endedAt: cycle.to === null ? endOf(fleet, key) : null,
  }
}

/** ¿Anotó algún llenado (tanque lleno, o la aguja con el tamaño del tanque)? */
function hasFillsIn(fleet: Fleet, key: VehicleKey, tickets: readonly TankTicket[]): boolean {
  return tickets.some(t => t.fullTank || (t.level !== null && capacityOf(fleet, key) !== null))
}

/** Cuándo termina un tanque, para ordenarlos (el actual va primero) */
const endInstant = (cycle: TankCycle) => cycle.to?.at ?? cycle.endedAt ?? Infinity

/** Tickets en orden; dos a la misma hora quedan uno después del otro (por cuándo se anotaron) */
function toTickets(rows: readonly TicketRow[]): TankTicket[] {
  const tickets = rows
    .map(row => {
      const date = toDateKey(row.date)
      return {
        created: row.createdAt.getTime(),
        ticket: {
          id: row.id,
          at: fillInstant(date, row.time),
          date,
          time: row.time,
          total: row.total,
          gallons: ticketGallons(row.total, row.gallons, row.pricePerGallon),
          fullTank: row.fullTank,
          level: row.fullTank ? null : row.tankLevel,
        },
      }
    })
    .sort((a, b) => a.ticket.at - b.ticket.at || a.created - b.created)
    .map(item => item.ticket)
  for (let i = 1; i < tickets.length; i++) {
    if (tickets[i].at <= tickets[i - 1].at) tickets[i].at = tickets[i - 1].at + 1
  }
  return tickets
}

function dayRange(start: string, end: string) {
  return { gte: dateKeyToUTC(start), lte: dateKeyToUTC(end) }
}

/**
 * Desde qué día leer los trabajos de un vehículo para que sus tanques salgan
 * siempre igual: su penúltimo tanque lleno antes de `day` (su tanque da los
 * galones por milla del siguiente) o, si no hay dos, su primer ticket.
 */
function jobsStart(tickets: readonly TankTicket[], day: string): string | null {
  const fulls = tickets.filter(t => t.fullTank && t.date < day)
  if (fulls.length >= 2) return fulls[fulls.length - 2].date
  return tickets[0]?.date ?? null
}

/** El vehículo en uso: el tamaño del tanque, su nombre y lo más que se le ha echado de una vez */
export async function tankInfo(userId: string): Promise<TankInfo> {
  const { vehicles, currentId } = await vehicleFleet(userId)
  const current = vehicles.find(v => v.id === currentId) ?? null
  const largest = await prisma.fuelExpense.aggregate({ where: { userId, ...(current ? { vehicleId: current.id } : {}) }, _max: { gallons: true } })
  return {
    gallons: current?.tankGallons ?? null,
    largestFill: largest._max.gallons,
    vehicle: vehicleName(current),
    vehicles: vehicles.filter(v => !v.archived).length,
  }
}

/** Los galones del tanque de ese vehículo (o del que está en uso); false si el vehículo no es suyo */
export async function setTankCapacity(userId: string, vehicleId: string | null, gallons: number | null): Promise<boolean> {
  return saveTankGallons(userId, vehicleId, gallons)
}

/**
 * Trabajos terminados hechos con el vehículo: los de Por Pago cerrados de
 * compañías que lo usan (o sin compañía) y los turnos de Por Hora de compañías
 * que lo usan. Con el Trip de la jornada, cada uno trae su parte de los galones
 * que marcó el carro ese día. Lo ganado lleva la propina cash solo con `withTips`.
 */
async function vehicleJobsBetween(userId: string, start: string, end: string, withTips = true): Promise<TankJob[]> {
  const date = dayRange(start, end)
  const [jobs, shifts, dayGallons] = await Promise.all([
    prisma.paymentEntry.findMany({
      where: { userId, ...COUNTED_JOBS, date, OR: [{ companyId: null }, { company: { usesVehicle: true } }] },
      select: {
        id: true, date: true, startTime: true, duration: true, jobNumber: true, client: true, tripMiles: true,
        ...paymentEarnedSelect,
        company: { select: { payType: true, fareRole: true, farePlan: true, parkingAllowance: true, name: true, color: true } },
      },
    }),
    prisma.timeEntry.findMany({
      where: { userId, duration: { not: null }, date, company: { usesVehicle: true } },
      select: {
        id: true, date: true, startTime: true, duration: true, jobNumber: true, calculatedAmount: true, companyId: true, vehicle: true, tripMiles: true, tip: true,
        company: { select: { name: true, color: true } },
      },
    }),
    dayGallonsBetween(userId, start, end),
  ])
  const shiftEarned = await shiftsEarned(userId, shifts)
  return withDayMeters([
    ...jobs.map(job => ({
      id: job.id,
      kind: 'payment' as const,
      at: job.startTime.getTime(),
      date: toDateKey(job.date),
      startTime: job.startTime.toISOString(),
      jobNumber: job.jobNumber,
      companyName: job.company?.name ?? job.client ?? null,
      companyColor: job.company?.color ?? null,
      earned: paymentJobEarned(job, withTips),
      tip: withTips ? job.tip ?? 0 : 0,
      fuelBack: paymentJobFuelBack(job),
      miles: job.tripMiles,
      hours: (job.duration ?? 0) / 3600,
      meterGallons: null,
    })),
    ...shifts.map((shift, i) => ({
      id: shift.id,
      kind: 'hourly' as const,
      at: shift.startTime.getTime(),
      date: toDateKey(shift.date),
      startTime: shift.startTime.toISOString(),
      jobNumber: shift.jobNumber,
      companyName: shift.company?.name ?? null,
      companyColor: shift.company?.color ?? null,
      earned: Math.round((shiftEarned[i] + shiftTip(shift, withTips)) * 100) / 100,
      tip: shiftTip(shift, withTips),
      fuelBack: 0,
      miles: shift.tripMiles,
      hours: (shift.duration ?? 0) / 3600,
      meterGallons: null,
    })),
  ], dayGallons)
}

/** El Trip de una jornada: sus lecturas, lo que marcó y la parte de cada trabajo del día */
export async function dayMeterSummary(userId: string, date: string): Promise<DayMeterSummary> {
  const [values, previous, jobs] = await Promise.all([getDayMeter(userId, date), previousEndReading(userId, date), vehicleJobsBetween(userId, date, date)])
  return {
    date,
    values,
    previous,
    measure: measureTrip(values),
    jobs: jobs
      .sort((a, b) => a.at - b.at)
      .map(job => ({
        id: job.id,
        kind: job.kind,
        name: job.companyName,
        color: job.companyColor,
        jobNumber: job.jobNumber,
        startTime: job.startTime,
        gallons: job.meterGallons,
      })),
  }
}

const earlier = (a: string, b: string) => (a < b ? a : b)
const later = (a: string, b: string) => (a > b ? a : b)

export interface TanksResult {
  cycles: TankCycle[]
  /** Ya anotó algún llenado (de cualquier vehículo) */
  hasFills: boolean
  /** Ya anotó algún llenado del vehículo que usa */
  currentHasFills: boolean
}

/**
 * Tanques de cada vehículo con trabajos entre `start` y `end` (inclusive), del
 * más nuevo al más viejo; si el periodo llega a hoy, primero el tanque actual
 * del vehículo en uso (estimado). Un tanque que empezó antes o se cerró
 * después sale en los dos periodos, entero: quien lo muestra deja solo sus
 * trabajos de esas fechas. Los tanques sin ningún trabajo salen en las fechas
 * en que se cerraron. El último tanque de un vehículo que se dejó de usar sale
 * también, estimado, si tiene trabajos en esas fechas.
 * Los tickets se leen hasta hoy: un "lleno" de después puede quitar una aguja
 * que no cuadra, y el tanque sale igual en todas las fechas.
 */
export async function tanksBetween(userId: string, start: string, end: string, withTips = true): Promise<TanksResult> {
  const today = getFloridaDateString()
  const last = end < today ? end : today
  const fleet = await fleetOf(userId)
  const tickets = await ticketsByVehicle(userId, fleet, today)
  const hasFills = [...tickets].some(([key, list]) => hasFillsIn(fleet, key, list))
  const currentHasFills = hasFillsIn(fleet, fleet.currentId, tickets.get(fleet.currentId) ?? [])

  // Los vehículos que se usaron (o a los que se les echó) desde `start`, y desde qué día hacen falta sus trabajos
  const startAt = wallInstant(start, null)
  const keys = [...tickets.keys()].filter(key => usedSince(fleet, key, startAt) || tickets.get(key)!.some(t => t.date >= start))
  const starts = keys.map(key => jobsStart(tickets.get(key)!, start)).filter((day): day is string => day !== null)
  if (starts.length === 0) return { cycles: [], hasFills, currentHasFills }
  const firstDay = starts.reduce(earlier)
  if (firstDay > last) return { cycles: [], hasFills, currentHasFills }

  // Hasta el lleno que cierra el último tanque del periodo: sus trabajos de
  // después también se llevan de su gasolina (sin ellos, cada uno saldría con más)
  const closingDay = (list: readonly TankTicket[]) => list.find(t => t.fullTank && t.date > last)?.date ?? today
  const lastDay = keys.map(key => closingDay(tickets.get(key)!)).reduce(later)
  const jobs = jobsByVehicle(fleet, await vehicleJobsBetween(userId, firstDay, lastDay, withTips))
  const inRange = (day: string) => day >= start && day <= end
  const cycles = keys.flatMap(key => buildTankCycles(tickets.get(key)!, jobs.get(key) ?? [], true, capacityOf(fleet, key)).cycles
    .map(cycle => withVehicle(cycle, key, fleet))
    .filter(cycle => {
      // Con trabajos en esas fechas, aunque el tanque empiece antes o se cierre después
      if (cycle.jobs.some(fuel => inRange(fuel.job.date))) return true
      // Sin trabajos en esas fechas: el que se cerró en ellas sin ninguno y, si llegan a hoy, el tanque actual
      if (cycle.to) return cycle.jobs.length === 0 && inRange(cycle.to.date)
      return cycle.endedAt === null && key === fleet.currentId && last === today
    }))
  return { cycles: cycles.sort((a, b) => endInstant(b) - endInstant(a)), hasFills, currentHasFills }
}

/**
 * Gasolina de un trabajo terminado y el tanque en que se hizo. `usesVehicle`
 * false si no se hizo con el vehículo (o no está terminado, o en Por Pago no
 * está cerrado); `fuel` null si aún no hay con qué calcularla. Lo ganado lleva
 * la propina cash solo con `withTips`.
 */
export async function fuelOfJob(userId: string, kind: 'payment' | 'hourly', id: string, withTips = true): Promise<JobFuelResult> {
  const select = { date: true, startTime: true, company: { select: { usesVehicle: true } } } as const
  const row = kind === 'payment'
    ? await prisma.paymentEntry.findFirst({ where: { id, userId, ...COUNTED_JOBS }, select })
    : await prisma.timeEntry.findFirst({ where: { id, userId, duration: { not: null } }, select })
  if (!row) return { usesVehicle: false }
  // Los trabajos de Por Pago sin compañía (clientes sueltos) se hacen con el vehículo
  const usesVehicle = row.company ? row.company.usesVehicle : kind === 'payment'
  if (!usesVehicle) return { usesVehicle: false }

  // El vehículo que estaba en uso cuando empezó, y sus tickets (todos, como en la pestaña Gasolina)
  const day = toDateKey(row.date)
  const today = getFloridaDateString()
  const at = row.startTime.getTime()
  const fleet = await fleetOf(userId)
  const key = vehicleAt(fleet.uses, at)
  const tickets = (await ticketsByVehicle(userId, fleet, today)).get(key) ?? []
  const from = jobsStart(tickets, day)
  if (!from) return { usesVehicle: true, fuel: null, cycle: null, jobs: 0 }
  // Los trabajos hasta el tanque lleno que cierra el del trabajo; sin él, hasta hoy
  const closing = tickets.find(t => t.fullTank && t.at > at)
  const until = closing && closing.date < today ? closing.date : today
  const jobs = jobsByVehicle(fleet, await vehicleJobsBetween(userId, earlier(from, day), until, withTips)).get(key) ?? []
  const { cycles, before: early } = buildTankCycles(tickets, jobs, true, capacityOf(fleet, key))

  const isThis = (fuel: JobFuel) => fuel.job.id === id && fuel.job.kind === kind
  for (const { jobs: fuels, ...cycle } of cycles.map(c => withVehicle(c, key, fleet))) {
    const fuel = fuels.find(isThis)
    if (fuel) return { usesVehicle: true, fuel: cycle.unpriced ? null : fuel, cycle, jobs: fuels.length }
  }
  const fuel = early.find(isThis) ?? null
  return { usesVehicle: true, fuel, cycle: null, jobs: 0 }
}

/** Compañías (sin archivar) de los dos modos y si usan el vehículo */
export async function vehicleSources(userId: string): Promise<VehicleSource[]> {
  const [payCompanies, companies] = await Promise.all([
    prisma.payCompany.findMany({ where: { userId, archived: false }, select: { id: true, name: true, color: true, usesVehicle: true }, orderBy: { createdAt: 'asc' } }),
    prisma.company.findMany({ where: { userId, archived: false }, select: { id: true, name: true, color: true, usesVehicle: true }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] }),
  ])
  return [
    ...payCompanies.map(c => ({ ...c, kind: 'payment' as const })),
    ...companies.map(c => ({ ...c, kind: 'hourly' as const })),
  ]
}

/** Marca si una compañía del usuario usa su vehículo; false si no es suya */
export async function setVehicleSource(userId: string, kind: 'payment' | 'hourly', id: string, usesVehicle: boolean): Promise<boolean> {
  const result = kind === 'payment'
    ? await prisma.payCompany.updateMany({ where: { id, userId }, data: { usesVehicle } })
    : await prisma.company.updateMany({ where: { id, userId }, data: { usesVehicle } })
  return result.count > 0
}
