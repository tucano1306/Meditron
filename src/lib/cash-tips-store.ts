// Servidor de las propinas en cash: los trabajos de Por Pago que las tienen en
// un periodo, y lo de hoy, la semana y el mes. Como todo lo demás, solo cuentan
// los trabajos cerrados.

import { prisma } from './prisma'
import { dateKeyToUTC } from './companies'
import { getFloridaDateString } from './utils'
import { currentPeriods } from './fuel'
import { COUNTED_JOBS, jobInclude, serializeJob } from './payment-store'
import type { PaymentJob } from './payment-jobs'
import { sumTips, type TipSummary, type TipTotals } from './cash-tips'

/**
 * Trabajos cerrados entre dos días (inclusive) con propina, del más nuevo al más
 * viejo. Sin los de las compañías de total del día: esa propina te la paga la
 * compañía con lo demás (no es cash)
 */
async function jobsWithTips(userId: string, start: string, end: string): Promise<PaymentJob[]> {
  const rows = await prisma.paymentEntry.findMany({
    where: {
      userId, ...COUNTED_JOBS, date: { gte: dateKeyToUTC(start), lte: dateKeyToUTC(end) }, tip: { gt: 0 },
      OR: [{ companyId: null }, { company: { payType: { not: 'daily_total' } } }],
    },
    include: jobInclude,
    orderBy: [{ date: 'desc' }, { startTime: 'desc' }],
  })
  return rows.map(serializeJob)
}

/** Los trabajos con propina de un periodo y lo que suman */
export async function tipsBetween(userId: string, start: string, end: string): Promise<{ jobs: PaymentJob[]; totals: TipTotals }> {
  const jobs = await jobsWithTips(userId, start, end)
  return { jobs, totals: sumTips(jobs) }
}

/** Hoy, la semana (lunes a domingo) y el mes en curso */
export async function tipSummary(userId: string): Promise<TipSummary> {
  const periods = currentPeriods(getFloridaDateString())
  const jobs = await jobsWithTips(userId, periods.from, periods.to)
  const within = ({ start, end }: { start: string; end: string }) => sumTips(jobs.filter(job => job.date >= start && job.date <= end))
  return {
    today: within(periods.today),
    week: within(periods.week),
    month: within(periods.month),
  }
}
