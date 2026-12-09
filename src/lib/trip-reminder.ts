// Cuándo pedir la foto del Trip del tablero (solo servidor), y solo a quien
// lo registra con alguna compañía (opción "Registrar Trip del día"). Dos momentos:
// - Al terminar un trabajo: hoy el Trip empezó, un trabajo de esas compañías
//   terminó después de la última foto del final y no hay otro corriendo. Cada
//   foto reemplaza la anterior, así que la última del día es la que vale.
// - Al día siguiente: la última jornada empezó el Trip y le faltó la foto del
//   final. El Trip guarda cómo quedó hasta que se pone en cero, así que se
//   pide mientras hoy todavía no se empieza.

import type { Prisma } from '@prisma/client'
import { prisma } from './prisma'
import { addDaysToKey, dateKeyToUTC, toDateKey } from './companies'
import { endReading, startReading, type MeterReading } from './trip-meter'

export type TripReminder =
  /** Falta (o hay que poner al día) la foto del final de hoy */
  | { kind: 'update'; date: string; endedAt: string; end: MeterReading | null }
  /** A la jornada `date` le faltó la foto del final */
  | { kind: 'missed'; date: string }

/** Días hacia atrás en que todavía se pide la foto que faltó */
const MISSED_DAYS = 7

/** Trabajos de las compañías con las que se registra el Trip del día */
const TRIP_JOBS = { company: { tripMeter: true, archived: false } } satisfies Prisma.PaymentEntryWhereInput

const valuesSelect = { startMiles: true, startMpg: true, endMiles: true, endMpg: true } as const

export async function tripReminder(userId: string, today: string): Promise<TripReminder | null> {
  const registers = await prisma.payCompany.count({ where: { userId, tripMeter: true, archived: false } })
  if (registers === 0) return null
  const todayUTC = dateKeyToUTC(today)
  const [row, last, jobs] = await Promise.all([
    prisma.dayMeter.findUnique({ where: { userId_date: { userId, date: todayUTC } }, select: { ...valuesSelect, updatedAt: true } }),
    prisma.dayMeter.findFirst({
      where: { userId, date: { lt: todayUTC, gte: dateKeyToUTC(addDaysToKey(today, -MISSED_DAYS)) } },
      orderBy: { date: 'desc' },
      select: { date: true, ...valuesSelect },
    }),
    // Desde ayer: un cronómetro que pasó la medianoche sigue corriendo
    prisma.paymentEntry.findMany({
      where: { userId, date: { gte: dateKeyToUTC(addDaysToKey(today, -1)), lte: todayUTC }, ...TRIP_JOBS },
      select: { date: true, completed: true, endPending: true, endTime: true },
    }),
  ])
  const todayJobs = jobs.filter(job => toDateKey(job.date) === today)

  if (!row || !startReading(row)) {
    // Hoy todavía no se empieza: si a la jornada anterior le faltó el final, aún se puede
    const missed = last && startReading(last) && !endReading(last) && todayJobs.length === 0
    return missed ? { kind: 'missed', date: toDateKey(last.date) } : null
  }

  // Mientras un trabajo corre (o espera su hora de fin) no se pide nada
  if (jobs.some(job => !job.completed || job.endPending)) return null
  let ended: Date | null = null
  for (const job of todayJobs) {
    if (job.endTime && (!ended || job.endTime > ended)) ended = job.endTime
  }
  if (!ended) return null
  const end = endReading(row)
  if (end && row.updatedAt >= ended) return null
  return { kind: 'update', date: today, endedAt: ended.toISOString(), end }
}
