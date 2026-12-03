// Lo que ganó el usuario cada día, sumando sus dos modos: trabajos de Por Pago
// (pago + propina; los tolls, parking y misceláneos se los devuelven, no son
// ganancia) y turnos de Por Hora. Sirve para comparar con lo que gasta (p. ej.
// la gasolina). Solo servidor.

import { prisma } from './prisma'
import { dateKeyToUTC, ruleFor, toDateKey } from './companies'
import { loadCompanies } from './company-store'
import { fareRefundsOf } from './fare-store'
import { jobEarned } from './payment-jobs'

const cents = (value: number) => Math.round(value * 100) / 100

/** Lo ganado cada día (YYYY-MM-DD) entre `start` y `end`, inclusive; los días sin nada no están */
export async function earnedByDay(userId: string, start: string, end: string): Promise<Map<string, number>> {
  const date = { gte: dateKeyToUTC(start), lte: dateKeyToUTC(end) }
  const [jobs, shifts] = await Promise.all([
    prisma.paymentEntry.findMany({
      where: { userId, completed: true, date },
      select: {
        date: true, amount: true, tip: true,
        fare: { select: { charges: true, paidLines: true } },
        company: { select: { farePlan: true } },
      },
    }),
    prisma.timeEntry.findMany({
      where: { userId, duration: { not: null }, date },
      select: { date: true, duration: true, calculatedAmount: true, companyId: true },
    }),
  ])

  const byDay = new Map<string, number>()
  const add = (day: Date, amount: number) => {
    if (amount <= 0) return
    const key = toDateKey(day)
    byDay.set(key, (byDay.get(key) ?? 0) + amount)
  }

  for (const job of jobs) {
    const fare = job.fare ? { refunds: fareRefundsOf(job.fare, job.company?.farePlan) } : null
    add(job.date, jobEarned({ amount: job.amount ?? 0, tip: job.tip ?? 0, fare }))
  }

  // Un turno sin monto calculado se cuenta con la tarifa de su compañía ese día
  const needRates = shifts.some(s => s.calculatedAmount === null)
  const companies = needRates ? new Map((await loadCompanies(userId)).map(c => [c.id, c])) : new Map()
  for (const shift of shifts) {
    if (shift.calculatedAmount !== null) {
      add(shift.date, shift.calculatedAmount)
      continue
    }
    const company = shift.companyId ? companies.get(shift.companyId) : undefined
    if (!company || company.payRules.length === 0) continue
    add(shift.date, ((shift.duration ?? 0) / 3600) * ruleFor(company, toDateKey(shift.date)).hourlyRate)
  }

  for (const [key, value] of byDay) byDay.set(key, cents(value))
  return byDay
}

/** Lo ganado en los días de `byDay` que están entre `start` y `end`, inclusive */
export function earnedBetween(byDay: ReadonlyMap<string, number>, start: string, end: string): number {
  let total = 0
  for (const [key, value] of byDay) {
    if (key >= start && key <= end) total += value
  }
  return cents(total)
}
