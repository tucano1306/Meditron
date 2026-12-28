// Pagos que hace la compañía en Por Pago: cuánto, qué día, cómo, con qué
// número y los trabajos (o días) que cubre. Lo que debía pagar sale de esos
// trabajos, así se ve si pagó de más o de menos. Lo comparten el servidor y la app.

import { jobOwed, type PaymentJob, type PaymentMethod } from './payment-jobs'

export const JOB_PAYMENT_LIMITS = { amount: 1_000_000, reference: 60, note: 300, jobs: 500 } as const

/** Un trabajo cubierto por un pago (o que se puede cubrir): lo que se debe por él */
export interface CoveredJob {
  id: string
  /** YYYY-MM-DD (día en Florida) */
  date: string
  startTime: string
  /** Cliente o número; null si no se anotó */
  label: string | null
  /** Pago + tolls, parking y misceláneos que devuelve la compañía */
  owed: number
}

export interface JobPayment {
  id: string
  companyId: string | null
  company: { name: string; color: string; perDay: boolean } | null
  /** YYYY-MM-DD (día en Florida) */
  paidOn: string
  /** Lo que pagaron (bruto) */
  amount: number
  /** Lo que llegó al banco, si fue menos */
  netAmount: number | null
  method: PaymentMethod | null
  /** # de cheque, depósito o transferencia */
  reference: string | null
  note: string | null
  jobs: CoveredJob[]
  /** Las fotos del reporte de pago o del depósito que lo respaldan (sin ellas no deja nada cobrado) */
  proofs: { id: string; at: string }[]
}

const cents = (value: number) => Math.round(value * 100) / 100

type CoverableJob = Pick<PaymentJob, 'id' | 'date' | 'startTime' | 'client' | 'jobNumber' | 'amount' | 'tip' | 'tolls' | 'parking' | 'misc'>

export function coveredJobOf(job: CoverableJob): CoveredJob {
  return {
    id: job.id,
    date: job.date,
    startTime: job.startTime,
    label: job.client ?? (job.jobNumber ? `#${job.jobNumber}` : null),
    owed: jobOwed(job),
  }
}

/** Lo que calcula la app por unos trabajos */
export function owedOf(jobs: readonly Pick<CoveredJob, 'owed'>[]): number {
  return cents(jobs.reduce((sum, job) => sum + job.owed, 0))
}

/** Lo que pagaron menos lo que calcula la app (+ de más, − de menos) */
export function paymentDifference(amount: number, jobs: readonly Pick<CoveredJob, 'owed'>[]): number {
  return cents(amount - owedOf(jobs))
}

/** Lo que se elige al anotar un pago: un día (compañías que pagan por día) o un trabajo */
export interface PayUnit {
  key: string
  date: string
  label: string | null
  ids: string[]
  owed: number
}

/** Los trabajos en días o uno por uno, del más nuevo al más viejo */
export function payUnits(jobs: readonly CoveredJob[], perDay: boolean): PayUnit[] {
  const sorted = [...jobs].sort((a, b) => b.date.localeCompare(a.date) || b.startTime.localeCompare(a.startTime))
  const units = new Map<string, PayUnit>()
  for (const job of sorted) {
    const key = perDay ? job.date : job.id
    const unit = units.get(key)
    if (!unit) {
      units.set(key, { key, date: job.date, label: job.label, ids: [job.id], owed: job.owed })
      continue
    }
    unit.ids.push(job.id)
    unit.owed = cents(unit.owed + job.owed)
    unit.label = [unit.label, job.label].filter(Boolean).join(', ') || null
  }
  return [...units.values()]
}
