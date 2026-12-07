// Servidor del Trip de la jornada: las lecturas de cada día y los galones que
// marcó el carro por día, para repartir la gasolina. Solo servidor.

import { prisma } from './prisma'
import { dateKeyToUTC, toDateKey } from './companies'
import { EMPTY_METER, measureTrip, type PreviousReading, type TripMeterValues } from './trip-meter'

const valuesSelect = { startMiles: true, startMpg: true, endMiles: true, endMpg: true } as const

export async function getDayMeter(userId: string, date: string): Promise<TripMeterValues> {
  const row = await prisma.dayMeter.findUnique({ where: { userId_date: { userId, date: dateKeyToUTC(date) } }, select: valuesSelect })
  return row ?? EMPTY_METER
}

/**
 * Cómo quedó el Trip al terminar la última jornada anterior a `date` que lo
 * anotó: si no se pone en cero, el día siguiente empieza ahí.
 */
export async function previousEndReading(userId: string, date: string): Promise<PreviousReading | null> {
  const row = await prisma.dayMeter.findFirst({
    where: { userId, date: { lt: dateKeyToUTC(date) }, endMiles: { not: null }, endMpg: { not: null } },
    orderBy: { date: 'desc' },
    select: { date: true, endMiles: true, endMpg: true },
  })
  return row ? { date: toDateKey(row.date), reading: { miles: row.endMiles!, mpg: row.endMpg! } } : null
}

/** Guarda las lecturas que vienen; si el día queda sin ninguna, se borra */
export async function saveDayMeter(userId: string, date: string, patch: Partial<TripMeterValues>): Promise<TripMeterValues> {
  const key = { userId, date: dateKeyToUTC(date) }
  const values = { ...(await getDayMeter(userId, date)), ...patch }
  if (Object.values(values).every(v => v === null)) {
    await prisma.dayMeter.deleteMany({ where: key })
    return EMPTY_METER
  }
  return prisma.dayMeter.upsert({
    where: { userId_date: key },
    create: { ...key, ...values },
    update: patch,
    select: valuesSelect,
  })
}

/** Galones que marcó el Trip en cada día (solo los días con una medida que sirva) */
export async function dayGallonsBetween(userId: string, start: string, end: string): Promise<Map<string, number>> {
  const rows = await prisma.dayMeter.findMany({
    where: { userId, date: { gte: dateKeyToUTC(start), lte: dateKeyToUTC(end) } },
    select: { date: true, ...valuesSelect },
  })
  const days = new Map<string, number>()
  for (const { date, ...values } of rows) {
    const measure = measureTrip(values)
    if (measure.status === 'ok') days.set(toDateKey(date), measure.gallons)
  }
  return days
}
