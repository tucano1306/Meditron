// Servidor de los gastos del viaje (tolls, parking, misceláneos): los trabajos
// de Por Pago que los tienen en un periodo, los misceláneos del negocio
// anotados aparte, y lo de hoy, la semana y el mes.

import { prisma } from './prisma'
import { dateKeyToUTC } from './companies'
import { getFloridaDateString } from './utils'
import { currentPeriods } from './fuel'
import { COUNTED_JOBS, jobInclude, serializeJob } from './payment-store'
import type { PaymentJob } from './payment-jobs'
import type { MiscExpense } from './misc-expenses'
import { miscBetween } from './misc-expense-store'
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

/** Los trabajos con gastos del viaje de un periodo, los misceláneos aparte y lo que suman */
export async function tripExpensesBetween(userId: string, start: string, end: string): Promise<{ jobs: PaymentJob[]; misc: MiscExpense[]; totals: TripExpenseTotals }> {
  const [jobs, misc] = await Promise.all([jobsWithExpenses(userId, start, end), miscBetween(userId, start, end)])
  return { jobs, misc, totals: sumTripExpenses(jobs, null, misc) }
}

/** Hoy, la semana (lunes a domingo) y el mes en curso */
export async function tripExpenseSummary(userId: string): Promise<TripExpenseSummary> {
  const periods = currentPeriods(getFloridaDateString())
  const [jobs, misc] = await Promise.all([jobsWithExpenses(userId, periods.from, periods.to), miscBetween(userId, periods.from, periods.to)])
  const within = ({ start, end }: { start: string; end: string }) => sumTripExpenses(
    jobs.filter(job => job.date >= start && job.date <= end),
    null,
    misc.filter(e => e.date >= start && e.date <= end),
  )
  return {
    today: within(periods.today),
    week: within(periods.week),
    month: within(periods.month),
  }
}
