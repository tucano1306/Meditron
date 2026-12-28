// Las paradas extra (ST) y esperas (WT) de un trabajo que vino de un correo.
// No tienen columna propia en el trabajo: están en su próximo (UpcomingJob),
// que queda unido al trabajo al comenzarlo o al anotarlo con ese número. Solo
// se leen, y siempre del mismo usuario y del mismo trabajo (no se cruzan entre
// compañías: el próximo sigue al trabajo si se pasa a otra).

import { prisma } from './prisma'
import { isMissingTable } from './dispatch-schema'
import { routeStopsOf, type RouteStop } from './route-stops'

export type TripStopsKind = 'payment' | 'hourly'

/** Las paradas de varios trabajos de un usuario (los que no vinieron de un correo no salen) */
export async function tripStopsByEntry(userId: string, kind: TripStopsKind, ids: readonly string[]): Promise<Map<string, RouteStop[]>> {
  const byEntry = new Map<string, RouteStop[]>()
  if (ids.length === 0) return byEntry
  try {
    const rows = await prisma.upcomingJob.findMany({
      where: { userId, ...(kind === 'payment' ? { paymentEntryId: { in: [...ids] } } : { timeEntryId: { in: [...ids] } }) },
      select: { stops: true, paymentEntryId: true, timeEntryId: true },
      // Si dos correos quedaron unidos al mismo trabajo, manda el más nuevo
      orderBy: { receivedAt: 'desc' },
    })
    for (const row of rows) {
      const id = kind === 'payment' ? row.paymentEntryId : row.timeEntryId
      if (id && !byEntry.has(id)) byEntry.set(id, routeStopsOf(row.stops))
    }
  } catch (error) {
    // Sin las tablas de los trabajos por correo no hay paradas
    if (!isMissingTable(error)) throw error
  }
  return byEntry
}

/** Las paradas de un trabajo, en orden ([] si no vino de un correo o no trae) */
export async function tripStopsOf(userId: string, kind: TripStopsKind, entryId: string): Promise<RouteStop[]> {
  return (await tripStopsByEntry(userId, kind, [entryId])).get(entryId) ?? []
}
