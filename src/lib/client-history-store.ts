// Servidor del historial de un cliente que repites (ver client-history): los
// viajes del cliente de un trabajo o de un próximo, en su misma compañía y con
// la misma cuenta que las estrellas de su tarjeta (ese viaje también), y lo de
// cada viaje (cuándo, la ruta, lo que te tocó y la propina). Solo lee, y solo
// del usuario: nunca de otra compañía.

import { prisma } from './prisma'
import type { ClientHistory, ClientHistoryVisit, HistoryTarget } from './client-history'
import { companyUpcoming, type DispatchMode } from './dispatch-store'
import { jobPay } from './payment-jobs'
import { jobInclude, serializeJob } from './payment-store'
import { canRepeat, clientMatches, newestFirst, sameClientName, summarizeTrips, tipOf, type ClientVisit } from './repeat-clients'
import { paymentHistory, upcomingHistory, visitOfRow, visitOfUpcoming } from './repeat-clients-store'

/** El trabajo tocado: quién es el cliente y contra qué viajes se compara */
interface Base {
  readonly name: string | null
  readonly companyName: string | null
  /** null: sin compañía (no se compara con ninguna) */
  readonly visit: ClientVisit | null
  readonly history: () => Promise<ClientVisit[]>
}

async function jobBase(userId: string, id: string): Promise<Base | null> {
  const row = await prisma.paymentEntry.findFirst({
    where: { id, userId },
    select: {
      id: true,
      companyId: true,
      jobNumber: true,
      startTime: true,
      client: true,
      tripFrom: true,
      tripTo: true,
      tip: true,
      fare: { select: { passenger: true } },
      company: { select: { name: true } },
    },
  })
  if (!row) return null
  return {
    name: row.fare?.passenger || row.client,
    companyName: row.company?.name ?? null,
    visit: visitOfRow(row),
    history: () => paymentHistory(userId, [row.companyId]),
  }
}

async function upcomingBase(userId: string, id: string): Promise<Base | null> {
  const row = await prisma.upcomingJob.findFirst({
    where: { id, userId },
    include: { payCompany: { select: { name: true } }, company: { select: { name: true } } },
  })
  if (!row) return null
  const mode: DispatchMode | null = row.payCompanyId ? 'payment' : row.companyId ? 'hourly' : null
  const companyId = row.payCompanyId ?? row.companyId
  // Sin compañía todavía: no se compara con los viajes de ninguna
  if (!mode || !companyId) return { name: row.passenger, companyName: null, visit: null, history: async () => [] }
  return {
    name: row.passenger,
    companyName: (mode === 'payment' ? row.payCompany?.name : row.company?.name) ?? null,
    visit: visitOfUpcoming(row, companyId),
    history: async () => upcomingHistory(userId, mode, companyId, await companyUpcoming(userId, mode, companyId)),
  }
}

const secondsBetween = (start: Date, end: Date | null) => (end ? Math.max(0, Math.round((end.getTime() - start.getTime()) / 1000)) : null)

/** Lo de cada viaje, en el mismo orden (el más reciente primero) */
async function detailsOf(userId: string, visits: readonly ClientVisit[]): Promise<ClientHistoryVisit[]> {
  const idsOf = (source: ClientVisit['source']) => visits.filter(visit => visit.source === source).map(visit => visit.id)
  const paymentIds = idsOf('payment')
  const hourlyIds = idsOf('hourly')
  const upcomingIds = idsOf('upcoming')
  const [jobs, started, upcoming] = await Promise.all([
    paymentIds.length > 0 ? prisma.paymentEntry.findMany({ where: { userId, id: { in: paymentIds } }, include: jobInclude }) : [],
    hourlyIds.length > 0
      ? prisma.upcomingJob.findMany({ where: { userId, id: { in: hourlyIds } }, select: { id: true, jobNumber: true, pickup: true, dropoff: true, timeEntryId: true } })
      : [],
    upcomingIds.length > 0
      ? prisma.upcomingJob.findMany({ where: { userId, id: { in: upcomingIds } }, select: { id: true, jobNumber: true, pickup: true, dropoff: true, pickupAt: true } })
      : [],
  ])
  const entryIds = started.flatMap(row => row.timeEntryId ?? [])
  const entries = entryIds.length > 0
    ? await prisma.timeEntry.findMany({
        where: { userId, id: { in: entryIds } },
        select: { id: true, startTime: true, endTime: true, duration: true, calculatedAmount: true, tip: true, tripFrom: true, tripTo: true },
      })
    : []

  const details = new Map<string, ClientHistoryVisit>()
  for (const row of jobs) {
    const job = serializeJob(row)
    details.set(row.id, {
      id: row.id,
      source: 'payment',
      at: job.startTime,
      jobNumber: job.jobNumber,
      from: job.tripFrom,
      to: job.tripTo,
      tip: tipOf(job),
      earned: jobPay(job),
      seconds: job.duration,
      state: job.closedAt ? 'done' : 'open',
    })
  }
  const entryById = new Map(entries.map(entry => [entry.id, entry]))
  for (const row of started) {
    const entry = row.timeEntryId ? entryById.get(row.timeEntryId) : undefined
    if (!entry) continue
    details.set(row.id, {
      id: row.id,
      source: 'hourly',
      at: entry.startTime.toISOString(),
      jobNumber: row.jobNumber,
      from: row.pickup ?? entry.tripFrom,
      to: row.dropoff ?? entry.tripTo,
      tip: tipOf(entry),
      earned: entry.calculatedAmount,
      seconds: entry.duration ?? secondsBetween(entry.startTime, entry.endTime),
      state: entry.endTime ? 'done' : 'open',
    })
  }
  for (const row of upcoming) {
    details.set(row.id, {
      id: row.id,
      source: 'upcoming',
      at: row.pickupAt?.toISOString() ?? null,
      jobNumber: row.jobNumber,
      from: row.pickup,
      to: row.dropoff,
      tip: 0,
      earned: null,
      seconds: null,
      state: 'upcoming',
    })
  }
  return visits.flatMap(visit => details.get(visit.id) ?? [])
}

/**
 * Los viajes del cliente de ese trabajo o próximo en su compañía, ese también
 * (`current`), con sus propinas. null si el trabajo no es del usuario o ya no está.
 */
export async function clientHistory(userId: string, target: HistoryTarget): Promise<ClientHistory | null> {
  const base = target.kind === 'job' ? await jobBase(userId, target.id) : await upcomingBase(userId, target.id)
  if (!base) return null
  const { visit } = base
  // Sin compañía no se compara con nada
  if (!visit) return { name: base.name, companyName: base.companyName, trips: 0, tips: 0, tipTotal: 0, visits: [] }
  const others = canRepeat(visit) ? (clientMatches([visit], await base.history()).get(visit.id) ?? []) : []
  const summary = summarizeTrips(visit, others)
  // Los que se reconocieron por la misma dirección, con el nombre que decían
  const byAddress = new Map(others.filter(other => !sameClientName(visit, other)).map(other => [other.id, other.name?.trim() || null]))
  const visits = (await detailsOf(userId, [visit, ...others].sort(newestFirst))).map(detail => {
    if (detail.id === visit.id) return { ...detail, current: true }
    return byAddress.has(detail.id) ? { ...detail, byAddress: { name: byAddress.get(detail.id) ?? null } } : detail
  })
  return { name: base.name, companyName: base.companyName, ...summary, visits }
}
