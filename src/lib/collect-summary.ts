// Lo que falta por cobrar con gastos (pago + tolls, parking y misceláneos que
// te devuelven; la propina cash no, ya la tienes). Sin Prisma: lo usa la app.

import { addDaysToKey } from './companies'
import { scheduledPeriod } from './pay-schedule'
import { companyTip, jobOwed, jobPay, type PaymentJob } from './payment-jobs'

export interface OwedSummary {
  /** Lo que te deben, gastos incluidos */
  total: number
  /** De eso, lo que te devuelven (tolls, parking y misceláneos) */
  extras: number
  count: number
  /** Día del trabajo más antiguo sin cobrar */
  oldest: string | null
  /** Días desde el más antiguo */
  oldestDays: number
  /** Lo de periodos de pago que todavía no cierran (aún no se debe) */
  upcoming: number
}

/** El periodo de pago del trabajo todavía no termina: lo de ahí aún no se debe */
export function isInOpenPeriod(job: PaymentJob, today: string): boolean {
  const period = scheduledPeriod(job.company?.paySchedules ?? [], job.date)
  return period !== null && period.end >= today
}

export function daysBetween(fromKey: string, toKey: string): number {
  let days = 0
  for (let key = fromKey; key < toKey && days < 3650; key = addDaysToKey(key, 1)) days += 1
  return days
}

const cents = (n: number) => Math.round(n * 100) / 100

/** `jobs`: los trabajos por cobrar que ya cuentan (cerrados) */
export function summarizeOwed(jobs: readonly PaymentJob[], today: string): OwedSummary {
  let total = 0
  let extras = 0
  let upcoming = 0
  let oldest: string | null = null
  for (const job of jobs) {
    const owed = jobOwed(job)
    total += owed
    // Lo que te devuelven (la propina que paga la compañía no es un gasto)
    extras += owed - jobPay(job) - companyTip(job)
    if (isInOpenPeriod(job, today)) upcoming += owed
    if (!oldest || job.date < oldest) oldest = job.date
  }
  return {
    total: cents(total),
    extras: cents(extras),
    count: jobs.length,
    oldest,
    oldestDays: oldest ? daysBetween(oldest, today) : 0,
    upcoming: cents(upcoming),
  }
}
