// Servidor de la gasolina por trabajo: lee los tickets y los trabajos hechos
// con el vehículo del usuario y arma los tanques (ver fuel-tanks.ts). Solo servidor.

import { prisma } from './prisma'
import { dateKeyToUTC, toDateKey } from './companies'
import { getFloridaDateString } from './utils'
import { paymentEarnedSelect, paymentJobEarned, paymentJobFuelBack, shiftsEarned } from './earnings-store'
import {
  buildTankCycles, fillInstant, ticketGallons, type JobFuel, type JobFuelResult, type TankCycle, type TankJob, type TankTicket, type VehicleSource,
} from './fuel-tanks'

const ticketSelect = { id: true, date: true, time: true, total: true, gallons: true, pricePerGallon: true, fullTank: true, createdAt: true } as const

type TicketRow = {
  id: string
  date: Date
  time: string | null
  total: number
  gallons: number | null
  pricePerGallon: number | null
  fullTank: boolean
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

/**
 * Trabajos terminados hechos con el vehículo: los de Por Pago de compañías que
 * lo usan (o sin compañía) y los turnos de Por Hora de compañías que lo usan
 */
async function vehicleJobsBetween(userId: string, start: string, end: string): Promise<TankJob[]> {
  const date = dayRange(start, end)
  const [jobs, shifts] = await Promise.all([
    prisma.paymentEntry.findMany({
      where: { userId, completed: true, date, OR: [{ companyId: null }, { company: { usesVehicle: true } }] },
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
  ])
  const shiftEarned = await shiftsEarned(userId, shifts)
  return [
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
    })),
  ]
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
  // Los dos llenados de antes del periodo: el que abre su primer tanque y el
  // anterior (su tanque da el precio por milla si el periodo no cierra ninguno)
  const [previous, inPeriod] = await Promise.all([
    fullFills(userId, start, 'before', 2),
    prisma.fuelExpense.findFirst({ where: { userId, fullTank: true, date: dayRange(start, last) }, select: { date: true } }),
  ])
  const firstDay = previous[0]?.date ?? (inPeriod ? toDateKey(inPeriod.date) : null)
  if (!firstDay) {
    const any = await prisma.fuelExpense.count({ where: { userId, fullTank: true } })
    return { cycles: [], hasFills: any > 0 }
  }
  const [tickets, jobs] = await Promise.all([ticketsBetween(userId, firstDay, last), vehicleJobsBetween(userId, firstDay, last)])
  const { cycles } = buildTankCycles(tickets, jobs, last === today)
  const shown = cycles.filter(cycle => (cycle.to === null ? true : cycle.to.date >= start && cycle.to.date <= end))
  return { cycles: shown.reverse(), hasFills: true }
}

/**
 * Gasolina de un trabajo terminado y el tanque en que se hizo. `usesVehicle`
 * false si no se hizo con el vehículo (o no está terminado); `fuel` null si
 * aún no hay con qué calcularla.
 */
export async function fuelOfJob(userId: string, kind: 'payment' | 'hourly', id: string): Promise<JobFuelResult> {
  const select = { date: true, company: { select: { usesVehicle: true } } } as const
  const row = kind === 'payment'
    ? await prisma.paymentEntry.findFirst({ where: { id, userId, completed: true }, select })
    : await prisma.timeEntry.findFirst({ where: { id, userId, duration: { not: null } }, select })
  if (!row) return { usesVehicle: false }
  // Los trabajos de Por Pago sin compañía (clientes sueltos) se hacen con el vehículo
  const usesVehicle = row.company ? row.company.usesVehicle : kind === 'payment'
  if (!usesVehicle) return { usesVehicle: false }

  const day = toDateKey(row.date)
  const today = getFloridaDateString()
  const [before, after] = await Promise.all([fullFills(userId, day, 'before', 2), fullFills(userId, day, 'from', 3)])
  const days = [...before, ...after].map(t => t.date)
  if (days.length === 0) return { usesVehicle: true, fuel: null, cycle: null, jobs: 0 }
  const first = days.reduce(earlier, day)
  const lastDay = days.reduce(later, day)
  const until = lastDay < today ? lastDay : today
  const [tickets, jobs] = await Promise.all([ticketsBetween(userId, first, until), vehicleJobsBetween(userId, first, until)])
  const { cycles, before: early } = buildTankCycles(tickets, jobs, true)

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
