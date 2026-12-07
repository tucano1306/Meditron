// Propinas en cash que el pasajero da aparte del pago: cuánto juntaste por
// día, semana o mes. No son de la compañía ni entran en lo que te debe. Sirve
// en el servidor y en el teléfono.

import type { PaymentJob } from './payment-jobs'

const cents = (value: number) => Math.round(value * 100) / 100

export interface TipTotals {
  total: number
  /** Trabajos con propina */
  jobs: number
}

/** Propinas de hoy, de la semana (lunes a domingo) y del mes en curso */
export interface TipSummary {
  today: TipTotals
  week: TipTotals
  month: TipTotals
}

export function sumTips(jobs: readonly Pick<PaymentJob, 'tip'>[]): TipTotals {
  const withTip = jobs.filter(job => job.tip > 0)
  return { total: cents(withTip.reduce((sum, job) => sum + job.tip, 0)), jobs: withTip.length }
}
