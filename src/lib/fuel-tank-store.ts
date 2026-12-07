// Servidor de la gasolina por trabajo: lee los tickets y los trabajos hechos
// con el vehículo del usuario y arma los tanques (ver fuel-tanks.ts). Solo servidor.

import { prisma } from './prisma'
import { dateKeyToUTC, toDateKey } from './companies'
import { getFloridaDateString } from './utils'
import type { TankInfo } from './fuel'
import { vehicleName } from './vehicle'
import { getVehicle, saveTankGallons } from './vehicle-store'
import { paymentEarnedSelect, paymentJobEarned, paymentJobFuelBack, shiftsEarned } from './earnings-store'
import { COUNTED_JOBS } from './payment-store'
import { dayGallonsBetween, getDayMeter } from './day-meter-store'
import { measureTrip, type DayMeterSummary } from './trip-meter'
import {
  buildTankCycles, fillInstant, ticketGallons, withDayMeters, type JobFuel, type JobFuelResult, type TankCycle, type TankJob, type TankTicket, type VehicleSource,
} from './fuel-tanks'

const ticketSelect = { id: true, date: true, time: true, total: true, gallons: true, pricePerGallon: true, fullTank: true, tankLevel: true, createdAt: true } as const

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
}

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

/** Tickets entre dos días (sin la foto) */
async function ticketsBetween(userId: string, start: string, end: string): Promise<TankTicket[]> {
  const rows = await prisma.fuelExpense.findMany({ where: { userId, date: dayRange(start, end) }, select: ticketSelect })
  return toTickets(rows)
}

/** Llenados (tanque lleno) más cercanos antes (desc) o desde (asc) un día */
async function fullFills(userId: string, day: string, direction: 'before' | 'from', take: number): Promise<TankTicket[]> {
  const rows = await prisma.fuelExpense.findMany({
    where: { userId, fullTank: true, date: direction === 'before' ? { lt: dateKeyToUTC(day) } : { gte: dateKeyToUTC(day) } },
    select: ticketSelect,
    orderBy: [{ date: direction === 'before' ? 'desc' : 'asc' }, { createdAt: direction === 'before' ? 'desc' : 'asc' }],
    take,
  })
  return toTickets(rows)
}

/** Día del primer ticket que anotó el usuario (null si no tiene) */
async function firstTicketDay(userId: string): Promise<string | null> {
  const row = await prisma.fuelExpense.findFirst({ where: { userId }, select: { date: true }, orderBy: { date: 'asc' } })
  return row ? toDateKey(row.date) : null
}

/**
 * Desde qué día leer los trabajos para que los tanques salgan siempre igual: el
 * penúltimo tanque lleno antes de `day` (su tanque da los galones por milla del
 * siguiente) o, si no hay dos, el primer ticket. Los tickets se leen todos.
 */
async function ticketsStart(userId: string, day: string): Promise<string | null> {
  const anchors = await fullFills(userId, day, 'before', 2)
  return anchors.length === 2 ? anchors[1].date : firstTicketDay(userId)
}

/** Galones que le caben al tanque del vehículo del usuario (null si no lo ha dicho) */
export async function tankCapacity(userId: string): Promise<number | null> {
  return (await getVehicle(userId))?.tankGallons ?? null
}

/** El tamaño del tanque, el vehículo y lo más que se le ha echado de una vez */
export async function tankInfo(userId: string): Promise<TankInfo> {
  const [vehicle, largest] = await Promise.all([
    getVehicle(userId),
    prisma.fuelExpense.aggregate({ where: { userId }, _max: { gallons: true } }),
  ])
  return { gallons: vehicle?.tankGallons ?? null, largestFill: largest._max.gallons, vehicle: vehicleName(vehicle) }
}

export async function setTankCapacity(userId: string, gallons: number | null): Promise<void> {
  await saveTankGallons(userId, gallons)
}

/**
 * Trabajos terminados hechos con el vehículo: los de Por Pago cerrados de
 * compañías que lo usan (o sin compañía) y los turnos de Por Hora de compañías
 * que lo usan. Con el Trip de la jornada, cada uno trae su parte de los galones
 * que marcó el carro ese día.
 */
async function vehicleJobsBetween(userId: string, start: string, end: string): Promise<TankJob[]> {
  const date = dayRange(start, end)
  const [jobs, shifts, dayGallons] = await Promise.all([
    prisma.paymentEntry.findMany({
      where: { userId, ...COUNTED_JOBS, date, OR: [{ companyId: null }, { company: { usesVehicle: true } }] },
      select: {
        id: true, date: true, startTime: true, duration: true, jobNumber: true, client: true, tripMiles: true,
        ...paymentEarnedSelect,
        company: { select: { farePlan: true, name: true, color: true } },
      },
    }),
    prisma.timeEntry.findMany({
      where: { userId, duration: { not: null }, date, company: { usesVehicle: true } },
      select: {
        id: true, date: true, startTime: true, duration: true, jobNumber: true, calculatedAmount: true, companyId: true, tripMiles: true,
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
      earned: paymentJobEarned(job),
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
      earned: Math.round(shiftEarned[i] * 100) / 100,
      fuelBack: 0,
      miles: shift.tripMiles,
      hours: (shift.duration ?? 0) / 3600,
      meterGallons: null,
    })),
  ], dayGallons)
}

/** El Trip de una jornada: sus lecturas, lo que marcó y la parte de cada trabajo del día */
export async function dayMeterSummary(userId: string, date: string): Promise<DayMeterSummary> {
  const [values, jobs] = await Promise.all([getDayMeter(userId, date), vehicleJobsBetween(userId, date, date)])
  return {
    date,
    values,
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

/**
 * Tanques que se cerraron entre `start` y `end` (inclusive), del más nuevo al
 * más viejo; si el periodo llega a hoy, primero el tanque actual (estimado).
 * `hasFills`: el usuario ya anotó algún tanque lleno.
 */
export async function tanksBetween(userId: string, start: string, end: string): Promise<{ cycles: TankCycle[]; hasFills: boolean }> {
  const today = getFloridaDateString()
  const last = end < today ? end : today
  const [firstDay, firstTicket, capacity] = await Promise.all([ticketsStart(userId, start), firstTicketDay(userId), tankCapacity(userId)])
  if (!firstDay || !firstTicket) return { cycles: [], hasFills: false }

  let cycles: TankCycle[] = []
  let points = 0
  if (firstDay <= last) {
    // Los tickets desde el primero (lo que costó la gasolina del tanque) hasta hoy (un "lleno" de
    // después puede quitar una aguja que no cuadra: el tanque sale igual que en las fechas de hoy);
    // los trabajos, desde el tanque que hace falta
    const [tickets, jobs] = await Promise.all([ticketsBetween(userId, firstTicket, today), vehicleJobsBetween(userId, firstDay, last)])
    ;({ cycles, points } = buildTankCycles(tickets, jobs, last === today, capacity))
  }
  // Sin llenados en estas fechas: ¿anotó alguno alguna vez? (si no, se explica cómo empezar)
  const hasFills = points > 0 || await prisma.fuelExpense.count({
    where: { userId, OR: [{ fullTank: true }, ...(capacity === null ? [] : [{ tankLevel: { not: null } }])] },
  }) > 0
  const shown = cycles.filter(cycle => (cycle.to === null ? true : cycle.to.date >= start && cycle.to.date <= end))
  return { cycles: shown.reverse(), hasFills }
}

/**
 * Gasolina de un trabajo terminado y el tanque en que se hizo. `usesVehicle`
 * false si no se hizo con el vehículo (o no está terminado, o en Por Pago no
 * está cerrado); `fuel` null si
 * aún no hay con qué calcularla.
 */
export async function fuelOfJob(userId: string, kind: 'payment' | 'hourly', id: string): Promise<JobFuelResult> {
  const select = { date: true, company: { select: { usesVehicle: true } } } as const
  const row = kind === 'payment'
    ? await prisma.paymentEntry.findFirst({ where: { id, userId, ...COUNTED_JOBS }, select })
    : await prisma.timeEntry.findFirst({ where: { id, userId, duration: { not: null } }, select })
  if (!row) return { usesVehicle: false }
  // Los trabajos de Por Pago sin compañía (clientes sueltos) se hacen con el vehículo
  const usesVehicle = row.company ? row.company.usesVehicle : kind === 'payment'
  if (!usesVehicle) return { usesVehicle: false }

  const day = toDateKey(row.date)
  const today = getFloridaDateString()
  const [from, firstTicket, after, capacity] = await Promise.all([ticketsStart(userId, day), firstTicketDay(userId), fullFills(userId, day, 'from', 3), tankCapacity(userId)])
  if (!from || !firstTicket) return { usesVehicle: true, fuel: null, cycle: null, jobs: 0 }
  const first = earlier(from, day)
  // Hasta el tanque lleno que cierra el del trabajo (con lo de en medio); sin él, hasta hoy
  const lastDay = after.length > 0 ? after.map(t => t.date).reduce(later, day) : today
  const until = lastDay < today ? lastDay : today
  const [tickets, jobs] = await Promise.all([ticketsBetween(userId, earlier(firstTicket, first), until), vehicleJobsBetween(userId, first, until)])
  const { cycles, before: early } = buildTankCycles(tickets, jobs, true, capacity)

  const isThis = (fuel: JobFuel) => fuel.job.id === id && fuel.job.kind === kind
  for (const { jobs: fuels, ...cycle } of cycles) {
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
