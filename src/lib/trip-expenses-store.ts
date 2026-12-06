// Servidor de los gastos del viaje (tolls, parking, misceláneos): los trabajos
// de Por Pago que los tienen en un periodo, y lo de hoy, la semana y el mes.

import { prisma } from './prisma'
import { dateKeyToUTC, getPayPeriod } from './companies'
import { getFloridaDateString } from './utils'
import { fuelRange } from './fuel'
import { COUNTED_JOBS, jobInclude, serializeJob } from './payment-store'
import type { PaymentJob } from './payment-jobs'
import { sumTripExpenses, tripExpenseTotal, type TripExpenseSummary, type TripExpenseTotals } from './trip-expenses'

/** Trabajos cerrados entre dos días (inclusive) con algún gasto del viaje, del más nuevo al más viejo */
async function jobsWithExpenses(userId: string, start: string, end: string): Promise<PaymentJob[]> {
  const rows = await prisma.paymentEntry.findMany({
    where: {
      userId,
      ...COUNTED_JOBS,
      date: { gte: dateKeyToUTC(start), lte: dateKeyToUTC(end) },
      // Anotados aparte, o en la tarifa (compañías de % del viaje)
      OR: [{ tolls: { gt: 0 } }, { parking: { gt: 0 } }, { misc: { gt: 0 } }, { fare: { isNot: null } }],
    },
    include: jobInclude,
    orderBy: [{ date: 'desc' }, { startTime: 'desc' }],
  })
  return rows.map(serializeJob).filter(job => tripExpenseTotal(job) > 0)
}

/** Los trabajos con gastos del viaje de un periodo y lo que suman */
export async function tripExpensesBetween(userId: string, start: string, end: string): Promise<{ jobs: PaymentJob[]; totals: TripExpenseTotals }> {
  const jobs = await jobsWithExpenses(userId, start, end)
  return { jobs, totals: sumTripExpenses(jobs) }
}

/** Hoy, la semana (lunes a domingo) y el mes en curso */
export async function tripExpenseSummary(userId: string): Promise<TripExpenseSummary> {
  const today = getFloridaDateString()
  const week = getPayPeriod(today, 1)
  const month = fuelRange('month', today)
  const from = week.start < month.start ? week.start : month.start
  const to = week.end > month.end ? week.end : month.end
  const jobs = await jobsWithExpenses(userId, from, to)
  const within = (start: string, end: string) => sumTripExpenses(jobs.filter(job => job.date >= start && job.date <= end))
  return {
    today: within(today, today),
    week: within(week.start, week.end),
    month: within(month.start, month.end),
  }
}
