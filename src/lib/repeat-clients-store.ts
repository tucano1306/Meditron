// Servidor de los clientes que repites (ver repeat-clients): trae los trabajos
// de la misma compañía que tienen nombre o dirección (por cualquiera de los dos
// se reconoce al cliente), y cuenta sus viajes contando el de la tarjeta.
//   - Por Pago: los trabajos anotados (PaymentEntry), con el pasajero de la
//     tarifa o el cliente y la ruta del viaje.
//   - Por Hora: las horas no guardan el cliente, así que cuentan los trabajos
//     que se comenzaron desde Próximos (su correo trae el pasajero) mientras la
//     hora siga en esa compañía. Los próximos se borran a los 45 días.
//   - Próximos: además, él mismo y los próximos de antes que no se cancelaron.
// Cada viaje trae la propina que anotaste en él (Por Pago: la del trabajo; Por
// Hora: la cash, no la que paga la compañía en su reporte).
// Solo lee: no guarda nada.

import type { Prisma, UpcomingJob } from '@prisma/client'
import { prisma } from './prisma'
import type { PaymentJob } from './payment-jobs'
import { canRepeat, repeatSummaries, type ClientVisit, type RepeatSummary } from './repeat-clients'

/** Trabajos de antes que se revisan como máximo (los más recientes) */
const MAX_HISTORY = 5000

/** Solo los que tienen nombre o dirección pueden ser de un cliente que repites */
const WITH_NAME_OR_PLACE: Prisma.PaymentEntryWhereInput = {
  OR: [{ client: { not: null } }, { fare: { is: { passenger: { not: null } } } }, { tripFrom: { not: null } }, { tripTo: { not: null } }],
}

const historySelect = {
  id: true,
  companyId: true,
  jobNumber: true,
  startTime: true,
  client: true,
  tripFrom: true,
  tripTo: true,
  tip: true,
  fare: { select: { passenger: true } },
} satisfies Prisma.PaymentEntrySelect

type HistoryRow = Prisma.PaymentEntryGetPayload<{ select: typeof historySelect }>

export const visitOfRow = (row: Omit<HistoryRow, 'tip'> & { tip?: number | null }): ClientVisit => ({
  id: row.id,
  companyId: row.companyId,
  jobNumber: row.jobNumber,
  at: row.startTime.getTime(),
  name: row.fare?.passenger || row.client,
  otherName: row.fare?.passenger ? row.client : null,
  places: [row.tripFrom, row.tripTo],
  tip: row.tip ?? 0,
  source: 'payment',
})

/** Los trabajos de Por Pago de esas compañías (y solo de ellas) */
export async function paymentHistory(userId: string, companyIds: readonly (string | null)[]): Promise<ClientVisit[]> {
  if (companyIds.length === 0) return []
  const rows = await prisma.paymentEntry.findMany({
    where: { userId, completed: true, OR: companyIds.map(companyId => ({ companyId })), AND: [WITH_NAME_OR_PLACE] },
    select: historySelect,
    orderBy: { startTime: 'desc' },
    take: MAX_HISTORY,
  })
  return rows.map(visitOfRow)
}

/** Los trabajos de Por Hora de esa compañía que se comenzaron desde Próximos */
export async function hourlyHistory(userId: string, companyId: string): Promise<ClientVisit[]> {
  const started = await prisma.upcomingJob.findMany({
    where: { userId, companyId, status: 'started', timeEntryId: { not: null }, OR: [{ passenger: { not: null } }, { pickup: { not: null } }, { dropoff: { not: null } }] },
    select: { id: true, jobNumber: true, passenger: true, pickup: true, dropoff: true, timeEntryId: true },
    orderBy: { startedAt: 'desc' },
    take: MAX_HISTORY,
  })
  if (started.length === 0) return []
  // La hora tiene que seguir en esa compañía (si se borró o se cambió de compañía, ya no cuenta)
  const entries = await prisma.timeEntry.findMany({
    where: { userId, companyId, id: { in: started.flatMap(row => row.timeEntryId ?? []) } },
    select: { id: true, startTime: true, tripFrom: true, tripTo: true, tip: true },
  })
  const byId = new Map(entries.map(entry => [entry.id, entry]))
  return started.flatMap(row => {
    const entry = row.timeEntryId ? byId.get(row.timeEntryId) : undefined
    if (!entry) return []
    return [{
      id: row.id,
      companyId,
      jobNumber: row.jobNumber,
      at: entry.startTime.getTime(),
      name: row.passenger,
      places: [row.pickup, row.dropoff, entry.tripFrom, entry.tripTo],
      tip: entry.tip,
      source: 'hourly' as const,
    }]
  })
}

const visitOfJob = (job: PaymentJob): ClientVisit => ({
  id: job.id,
  companyId: job.companyId,
  jobNumber: job.jobNumber,
  at: new Date(job.startTime).getTime(),
  name: job.fare?.passenger || job.client,
  otherName: job.fare?.passenger ? job.client : null,
  places: [job.tripFrom, job.tripTo],
  tip: job.tip,
  source: 'payment',
})

/**
 * Los trabajos con `clientTrips`: los viajes con ese cliente en su compañía
 * contando el suyo (solo si son 2 o más), y si te dio propina, en cuántos y
 * cuánto en total (`clientTips`, `clientTipTotal`). Si algo falla salen sin
 * estrellas: la lista de trabajos nunca se queda sin cargar por ellas
 */
export async function withRepeats(userId: string, jobs: readonly PaymentJob[]): Promise<PaymentJob[]> {
  try {
    const targets = jobs.map(visitOfJob).filter(canRepeat)
    if (targets.length === 0) return [...jobs]
    const companies = [...new Set(targets.map(visit => visit.companyId))]
    const summaries = repeatSummaries(targets, await paymentHistory(userId, companies))
    return jobs.map(job => {
      const summary = summaries.get(job.id)
      if (!summary) return job
      return summary.tips > 0
        ? { ...job, clientTrips: summary.trips, clientTips: summary.tips, clientTipTotal: summary.tipTotal }
        : { ...job, clientTrips: summary.trips }
    })
  } catch (error) {
    console.error('Error counting repeat clients:', error)
    return [...jobs]
  }
}

/** Un próximo: cuándo es la recogida (sin hora, después de todos) */
export const visitOfUpcoming = (row: Pick<UpcomingJob, 'id' | 'jobNumber' | 'pickupAt' | 'passenger' | 'pickup' | 'dropoff'>, companyId: string): ClientVisit => ({
  id: row.id,
  companyId,
  jobNumber: row.jobNumber,
  at: row.pickupAt?.getTime() ?? Number.MAX_SAFE_INTEGER,
  name: row.passenger,
  places: [row.pickup, row.dropoff],
  source: 'upcoming',
})

/** Los viajes con que se comparan los próximos de una compañía: los hechos y los próximos que no se cancelaron */
export async function upcomingHistory(userId: string, mode: 'payment' | 'hourly', companyId: string, rows: readonly UpcomingJob[]): Promise<ClientVisit[]> {
  const done = mode === 'payment' ? await paymentHistory(userId, [companyId]) : await hourlyHistory(userId, companyId)
  const upcoming = rows.filter(row => !row.cancelledAt).map(row => visitOfUpcoming(row, companyId))
  return [...done, ...upcoming]
}

/**
 * Los próximos de una compañía (todos de ella): los viajes con su cliente en
 * esa compañía contando el próximo (los hechos y los próximos de antes) y sus
 * propinas, por id (solo los de un cliente que repites). Si algo falla, ninguno
 * lleva estrellas y Próximos carga igual
 */
export async function upcomingRepeats(userId: string, mode: 'payment' | 'hourly', companyId: string, rows: readonly UpcomingJob[]): Promise<Map<string, RepeatSummary>> {
  try {
    const targets = rows.map(row => visitOfUpcoming(row, companyId)).filter(canRepeat)
    if (targets.length === 0) return new Map()
    return repeatSummaries(targets, await upcomingHistory(userId, mode, companyId, rows))
  } catch (error) {
    console.error('Error counting repeat clients:', error)
    return new Map()
  }
}
