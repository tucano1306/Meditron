// Junta lo que va en el correo que pide revisar un pago: los trabajos guardados,
// lo que falta (calculado aquí, no con lo que mande la app), las capturas del GPS
// y las fotos de la hoja. Solo servidor.

import type { Company } from './companies'
import { toDateKey } from './date-keys'
import { tripOf } from './job-email'
import { tripStopsByEntry } from './trip-stops-store'
import { payPeriodOf } from './pay-schedule'
import { prisma } from './prisma'
import type { ReviewEmailJob } from './review-email'
import type { ReviewRequest } from './reviewed-pay'
import { requestedFaults, type RequestedFaults } from './reviewed-store'

const photoOrder = { orderBy: { createdAt: 'asc' } } as const

/** Los trabajos para el correo, por fecha; null si alguno cambió o ya no está */
export async function loadReviewJobs(userId: string, company: Company, requests: readonly ReviewRequest[]): Promise<{ jobs: ReviewEmailJob[]; requested: RequestedFaults } | null> {
  const requested = await requestedFaults(userId, company, requests)
  if (!requested) return null
  const rows = await prisma.timeEntry.findMany({
    where: { userId, id: { in: [...requested.keys()] } },
    select: {
      id: true, date: true, startTime: true, endTime: true, jobNumber: true, vehicle: true, serviceType: true, duration: true, breakSeconds: true,
      tripFrom: true, tripTo: true, tripMiles: true, tripMinutes: true, tripRoundTrip: true,
      tripPhotos: { select: { id: true, mimeType: true, data: true }, ...photoOrder },
      reportPhotos: { select: { id: true, mimeType: true, data: true, hash: true }, ...photoOrder },
    },
    orderBy: { startTime: 'asc' },
  })
  if (rows.length !== requested.size) return null
  const stops = await tripStopsByEntry(userId, 'hourly', rows.map(row => row.id))

  const jobs = rows.flatMap((row): ReviewEmailJob[] => {
    const review = requested.get(row.id)
    if (!review) return []
    const date = toDateKey(row.date)
    const { start, end } = payPeriodOf(company, date)
    return [{
      id: row.id, date, startTime: row.startTime, endTime: row.endTime, jobNumber: row.jobNumber, vehicle: row.vehicle, serviceType: row.serviceType,
      seconds: row.duration, breakSeconds: row.breakSeconds ?? 0, period: { start, end }, trip: tripOf(row, stops.get(row.id)),
      gps: row.tripPhotos.map(photo => ({ ...photo, data: Buffer.from(photo.data) })),
      sheets: row.reportPhotos.map(photo => ({ ...photo, data: Buffer.from(photo.data) })),
      ...review,
    }]
  })
  return { jobs, requested }
}
