// Lo que ganó el usuario cada día, sumando sus dos modos: trabajos de Por Pago
// cerrados (pago + propina si se cuenta; los tolls, parking y misceláneos se los
// devuelven, no son ganancia) y turnos de Por Hora. Sirve para comparar con lo
// que gasta (p. ej. la gasolina). Solo servidor.

import type { JobFare, Prisma } from '@prisma/client'
import { prisma } from './prisma'
import { dateKeyToUTC, rateFor, toDateKey, type Company } from './companies'
import { loadCompanies } from './company-store'
import { fareFuelBackOf, fareRefundsOf, type ShareColumns } from './fare-store'
import { jobEarned } from './payment-jobs'
import { COUNTED_JOBS } from './payment-store'

const cents = (value: number) => Math.round(value * 100) / 100

/** Lo que se lee de un trabajo de Por Pago para saber lo ganado */
export const paymentEarnedSelect = {
  amount: true,
  tip: true,
  fare: { select: { charges: true, paidLines: true } },
  company: { select: { payType: true, fareRole: true, farePlan: true, parkingAllowance: true } },
} satisfies Prisma.PaymentEntrySelect

interface PaymentEarnedRow {
  amount: number | null
  tip: number | null
  fare: Pick<JobFare, 'charges' | 'paidLines'> | null
  company: ShareColumns | null
}

/** Lo ganado en un trabajo de Por Pago: pago (+ propina si se cuenta), sin lo que te devuelven */
export function paymentJobEarned(job: PaymentEarnedRow, withTips = true): number {
  const fare = job.fare ? { refunds: fareRefundsOf(job.fare, job.company, job.amount) } : null
  return jobEarned({ amount: job.amount ?? 0, tip: withTips ? job.tip ?? 0 : 0, fare })
}

/** Lo que la compañía paga para la gasolina dentro de un trabajo de Por Pago (Fuel Surcharge, TMP Fuel) */
export function paymentJobFuelBack(job: PaymentEarnedRow): number {
  return job.fare ? fareFuelBackOf(job.fare, job.company?.farePlan) : 0
}

interface ShiftEarnedRow {
  date: Date
  duration: number | null
  calculatedAmount: number | null
  companyId: string | null
  /** Su vehículo: decide la hora si la compañía tiene una por vehículo */
  vehicle?: string | null
}

/** La propina cash de un turno de Por Hora, si se cuenta */
export function shiftTip(shift: { tip: number | null }, withTips: boolean): number {
  return withTips ? shift.tip ?? 0 : 0
}

/**
 * Lo ganado en cada turno de Por Hora (en el mismo orden). Uno sin monto
 * calculado se cuenta con la tarifa de su compañía ese día; sin compañía, 0.
 */
export async function shiftsEarned(userId: string, shifts: readonly ShiftEarnedRow[]): Promise<number[]> {
  const needRates = shifts.some(s => s.calculatedAmount === null)
  const companies = needRates ? new Map((await loadCompanies(userId)).map(c => [c.id, c])) : new Map<string, Company>()
  return shifts.map(shift => {
    if (shift.calculatedAmount !== null) return shift.calculatedAmount
    const company = shift.companyId ? companies.get(shift.companyId) : undefined
    if (!company || company.payRules.length === 0) return 0
    return ((shift.duration ?? 0) / 3600) * rateFor(company, toDateKey(shift.date), shift.vehicle)
  })
}

/**
 * Lo ganado cada día (YYYY-MM-DD) entre `start` y `end`, inclusive, y lo que
 * las compañías pagaron para gasolina esos días (va dentro de lo ganado); los
 * días sin nada no están. La propina cash solo cuenta con `withTips` (la vista
 * "Con propina" de la app).
 */
export async function earningsByDay(userId: string, start: string, end: string, withTips = true): Promise<{ earned: Map<string, number>; fuelBack: Map<string, number> }> {
  const date = { gte: dateKeyToUTC(start), lte: dateKeyToUTC(end) }
  const [jobs, shifts] = await Promise.all([
    prisma.paymentEntry.findMany({
      where: { userId, ...COUNTED_JOBS, date },
      select: { date: true, ...paymentEarnedSelect },
    }),
    prisma.timeEntry.findMany({
      where: { userId, duration: { not: null }, date },
      select: { date: true, duration: true, calculatedAmount: true, companyId: true, vehicle: true, tip: true },
    }),
  ])

  const byDay = new Map<string, number>()
  const fuelBack = new Map<string, number>()
  const add = (map: Map<string, number>, day: Date, amount: number) => {
    if (amount <= 0) return
    const key = toDateKey(day)
    map.set(key, (map.get(key) ?? 0) + amount)
  }

  for (const job of jobs) {
    add(byDay, job.date, paymentJobEarned(job, withTips))
    add(fuelBack, job.date, paymentJobFuelBack(job))
  }
  const earned = await shiftsEarned(userId, shifts)
  shifts.forEach((shift, i) => add(byDay, shift.date, earned[i] + shiftTip(shift, withTips)))

  for (const map of [byDay, fuelBack]) {
    for (const [key, value] of map) map.set(key, cents(value))
  }
  return { earned: byDay, fuelBack }
}

/** La suma de los días de `byDay` que están entre `start` y `end`, inclusive */
export function earnedBetween(byDay: ReadonlyMap<string, number>, start: string, end: string): number {
  let total = 0
  for (const [key, value] of byDay) {
    if (key >= start && key <= end) total += value
  }
  return cents(total)
}
