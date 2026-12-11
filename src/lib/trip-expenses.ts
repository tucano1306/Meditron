// Gastos del viaje que el chofer anota en cada trabajo de Por Pago: tolls,
// parking y misceláneos. Cuánto se gastó en cada uno por día, semana o mes, y
// cuánto de eso devuelven las compañías. Sirve en el servidor y en el teléfono.

import { fareExtras } from './fare-share'
import { JOB_EXTRAS, jobExtras, jobRefunds, type JobExtraKey, type PaymentJob } from './payment-jobs'
import { miscTotal, type MiscExpense } from './misc-expenses'

const cents = (value: number) => Math.round(value * 100) / 100

/** Lo que hace falta de un trabajo para saber sus gastos del viaje */
export type TripExpenseJob = Pick<PaymentJob, JobExtraKey | 'amount' | 'tip' | 'fare'> & {
  readonly company: Pick<NonNullable<PaymentJob['company']>, 'payType'> | null
}

/**
 * Lo que anotaste en el trabajo por cada gasto: lo escrito aparte y, en las
 * compañías de % del viaje, las líneas de la tarifa (ahí se guardan).
 */
export function tripExpensesOf(job: TripExpenseJob): Record<JobExtraKey, number> {
  const inFare = job.company?.payType === 'fare_share' ? fareExtras(job.fare?.charges ?? []) : { tolls: 0, parking: 0, misc: 0 }
  return {
    tolls: cents(inFare.tolls + job.tolls),
    parking: cents(inFare.parking + job.parking),
    misc: cents(inFare.misc + job.misc),
  }
}

/** Lo que suman los gastos del viaje de un trabajo (con `only`, solo ese gasto) */
export function tripExpenseTotal(job: TripExpenseJob, only?: JobExtraKey | null): number {
  const spent = tripExpensesFor(job, only)
  return cents(spent.tolls + spent.parking + spent.misc)
}

export interface TripExpenseTotals extends Record<JobExtraKey, number> {
  /** Tolls + parking + misceláneos */
  total: number
  /** Lo que las compañías te devuelven de eso */
  refunded: number
  /** Trabajos con algún gasto del viaje */
  jobs: number
  /** Misceláneos del negocio anotados aparte (no son de un trabajo) */
  miscItems: number
}

export const EMPTY_TRIP_EXPENSES: TripExpenseTotals = { tolls: 0, parking: 0, misc: 0, total: 0, refunded: 0, jobs: 0, miscItems: 0 }

/** Lo anotado en el trabajo: todo o solo un gasto (`only`) */
export function tripExpensesFor(job: TripExpenseJob, only?: JobExtraKey | null): Record<JobExtraKey, number> {
  const spent = tripExpensesOf(job)
  return only ? { tolls: 0, parking: 0, misc: 0, [only]: spent[only] } : spent
}

/**
 * Los gastos del viaje de varios trabajos, por cada uno y en total; con `only`,
 * solo ese gasto. `outside`: misceláneos del negocio anotados aparte (suman en
 * misceláneos y nadie los devuelve)
 */
export function sumTripExpenses(
  jobs: readonly TripExpenseJob[],
  only?: JobExtraKey | null,
  outside: readonly Pick<MiscExpense, 'amount'>[] = [],
): TripExpenseTotals {
  const totals = { ...EMPTY_TRIP_EXPENSES }
  for (const job of jobs) {
    const spent = tripExpensesFor(job, only)
    const total = spent.tolls + spent.parking + spent.misc
    if (total <= 0) continue
    for (const { key } of JOB_EXTRAS) totals[key] = cents(totals[key] + spent[key])
    totals.total = cents(totals.total + total)
    totals.refunded = cents(totals.refunded + (only ? jobRefunds(job)[only] : jobExtras(job)))
    totals.jobs += 1
  }
  if (!only || only === 'misc') {
    const amount = miscTotal(outside)
    totals.misc = cents(totals.misc + amount)
    totals.total = cents(totals.total + amount)
    totals.miscItems = outside.length
  }
  return totals
}

/** Gastos del viaje de hoy, de la semana (lunes a domingo) y del mes en curso */
export interface TripExpenseSummary {
  today: TripExpenseTotals
  week: TripExpenseTotals
  month: TripExpenseTotals
}
