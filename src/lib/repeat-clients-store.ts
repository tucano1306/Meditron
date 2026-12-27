// Servidor de los clientes que repites (ver repeat-clients): trae los trabajos
// de antes de la misma compañía que tienen nombre y dirección, y cuenta.
//   - Por Pago: los trabajos anotados (PaymentEntry), con el pasajero de la
//     tarifa o el cliente y la ruta del viaje.
//   - Por Hora: las horas no guardan el cliente, así que cuentan los trabajos
//     que se comenzaron desde Próximos (su correo trae el pasajero) mientras la
//     hora siga en esa compañía. Los próximos se borran a los 45 días.
//   - Próximos: además, los próximos de antes que no se cancelaron.
// Solo lee: no guarda nada.

import type { Prisma, UpcomingJob } from '@prisma/client'
import { prisma } from './prisma'
import type { PaymentJob } from './payment-jobs'
import { canRepeat, earlierVisits, type ClientVisit } from './repeat-clients'

/** Trabajos de antes que se revisan como máximo (los más recientes) */
const MAX_HISTORY = 5000

/** Solo los que tienen nombre y dirección pueden ser de un cliente que repites */
const WITH_NAME_AND_PLACE: Prisma.PaymentEntryWhereInput[] = [
  { OR: [{ tripFrom: { not: null } }, { tripTo: { not: null } }] },
  { OR: [{ client: { not: null } }, { fare: { is: { passenger: { not: null } } } }] },
]

const historySelect = {
  id: true,
  companyId: true,
  jobNumber: true,
  startTime: true,
  client: true,
  tripFrom: true,
  tripTo: true,
  fare: { select: { passenger: true } },
} satisfies Prisma.PaymentEntrySelect

type HistoryRow = Prisma.PaymentEntryGetPayload<{ select: typeof historySelect }>

const visitOfRow = (row: HistoryRow): ClientVisit => ({
  id: row.id,
  companyId: row.companyId,
  jobNumber: row.jobNumber,
  at: row.startTime.getTime(),
  name: row.fare?.passenger || row.client,
  places: [row.tripFrom, row.tripTo],
})

/** Los trabajos de Por Pago de esas compañías (y solo de ellas) */
async function paymentHistory(userId: string, companyIds: readonly (string | null)[]): Promise<ClientVisit[]> {
  if (companyIds.length === 0) return []
  const rows = await prisma.paymentEntry.findMany({
    where: { userId, completed: true, OR: companyIds.map(companyId => ({ companyId })), AND: WITH_NAME_AND_PLACE },
    select: historySelect,
    orderBy: { startTime: 'desc' },
    take: MAX_HISTORY,
  })
  return rows.map(visitOfRow)
}

/** Los trabajos de Por Hora de esa compañía que se comenzaron desde Próximos */
async function hourlyHistory(userId: string, companyId: string): Promise<ClientVisit[]> {
  const started = await prisma.upcomingJob.findMany({
    where: { userId, companyId, status: 'started', timeEntryId: { not: null }, passenger: { not: null } },
    select: { id: true, jobNumber: true, passenger: true, pickup: true, dropoff: true, timeEntryId: true },
    orderBy: { startedAt: 'desc' },
    take: MAX_HISTORY,
  })
  if (started.length === 0) return []
  // La hora tiene que seguir en esa compañía (si se borró o se cambió de compañía, ya no cuenta)
  const entries = await prisma.timeEntry.findMany({
    where: { userId, companyId, id: { in: started.flatMap(row => row.timeEntryId ?? []) } },
    select: { id: true, startTime: true, tripFrom: true, tripTo: true },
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
    }]
  })
}

const visitOfJob = (job: PaymentJob): ClientVisit => ({
  id: job.id,
  companyId: job.companyId,
  jobNumber: job.jobNumber,
  at: new Date(job.startTime).getTime(),
  name: job.fare?.passenger || job.client,
  places: [job.tripFrom, job.tripTo],
})

/**
 * Los trabajos con `repeats`: cuántas veces llevaste antes a ese cliente en su
 * compañía (solo si ya lo llevaste). Si algo falla salen sin estrellas: la
 * lista de trabajos nunca se queda sin cargar por ellas
 */
export async function withRepeats(userId: string, jobs: readonly PaymentJob[]): Promise<PaymentJob[]> {
  try {
    const targets = jobs.map(visitOfJob).filter(canRepeat)
    if (targets.length === 0) return [...jobs]
    const companies = [...new Set(targets.map(visit => visit.companyId))]
    const counts = earlierVisits(targets, await paymentHistory(userId, companies))
    return jobs.map(job => {
      const repeats = counts.get(job.id)
      return repeats ? { ...job, repeats } : job
    })
  } catch (error) {
    console.error('Error counting repeat clients:', error)
    return [...jobs]
  }
}

/** Un próximo: cuándo es la recogida (sin hora, después de todos) */
const visitOfUpcoming = (row: UpcomingJob, companyId: string): ClientVisit => ({
  id: row.id,
  companyId,
  jobNumber: row.jobNumber,
  at: row.pickupAt?.getTime() ?? Number.MAX_SAFE_INTEGER,
  name: row.passenger,
  places: [row.pickup, row.dropoff],
})

/**
 * Los próximos de una compañía (todos de ella): cuántas veces llevaste antes a
 * su cliente en esa compañía, por id (solo los que ya lo llevaste). Si algo
 * falla, ninguno lleva estrellas y Próximos carga igual
 */
export async function upcomingRepeats(userId: string, mode: 'payment' | 'hourly', companyId: string, rows: readonly UpcomingJob[]): Promise<Map<string, number>> {
  try {
    const targets = rows.map(row => visitOfUpcoming(row, companyId)).filter(canRepeat)
    if (targets.length === 0) return new Map()
    const done = mode === 'payment' ? await paymentHistory(userId, [companyId]) : await hourlyHistory(userId, companyId)
    // Los próximos de antes también cuentan, menos los que se cancelaron
    const upcoming = rows.filter(row => !row.cancelledAt).map(row => visitOfUpcoming(row, companyId))
    return earlierVisits(targets, [...done, ...upcoming])
  } catch (error) {
    console.error('Error counting repeat clients:', error)
    return new Map()
  }
}
