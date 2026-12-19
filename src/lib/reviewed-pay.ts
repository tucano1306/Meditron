// Lo que llevas para cobrar de una compañía: los trabajos que ya se cotejaron
// con su reporte de pago, con el monto de la hoja y lo que no cumple lo
// acordado. Sin Prisma: lo comparten el servidor y la app.

import { round2 } from './job-pay'
import type { FaultKind, PayFault } from './pay-faults'

export interface ReviewedJob {
  id: string
  /** YYYY-MM-DD */
  date: string
  startTime: string
  jobNumber: string | null
  vehicle: string | null
  /** Lo que dice el reporte que pagan */
  paid: number
  /** Lo que no cumple lo acordado (vacío si la compañía ya lo corrigió) */
  faults: PayFault[]
  /** Ya pediste que lo revisen y no se ha resuelto */
  asked: boolean
  /** Cuándo se envió por correo por última vez */
  emailedAt: string | null
  /** Periodo de pago en el que cae */
  period: { start: string; end: string }
}

export interface ReviewedPay {
  /** Revisado y por cobrar: es la suma de `jobs` */
  total: number
  /** Del más nuevo al más viejo */
  jobs: ReviewedJob[]
  /** Los que ya marcaste como cobrados (los últimos) */
  collected: ReviewedJob[]
  /** Marcaste alguno en estos días: por si hay que corregirlo */
  justCollected: boolean
  /** Trabajos sin cobrar a los que les falta sumar la propina del vehículo o el driving time de su nota */
  unfilled: { count: number; amount: number }
}

/** Qué fallas de un trabajo se piden revisar */
export interface ReviewRequest {
  jobId: string
  kinds: FaultKind[]
}

export const sumPaid = (jobs: readonly ReviewedJob[]): number => round2(jobs.reduce((sum, job) => sum + job.paid, 0))

/** Lo que falta en las fallas de las que la app está segura, por trabajo */
export function sureFaults(job: ReviewedJob): PayFault[] {
  return job.faults.filter(fault => fault.sure)
}

/** Los trabajos con fallas que todavía no has pedido revisar */
export function toAsk(jobs: readonly ReviewedJob[]): ReviewedJob[] {
  return jobs.filter(job => !job.asked && sureFaults(job).length > 0)
}

export function missingIn(jobs: readonly ReviewedJob[]): number {
  return round2(jobs.flatMap(sureFaults).reduce((sum, fault) => sum + fault.missing, 0))
}

export interface ReviewedPeriod {
  start: string
  end: string
  jobs: ReviewedJob[]
  total: number
}

/** Los trabajos por periodo de pago, en el orden en que vienen */
export function byPeriod(jobs: readonly ReviewedJob[]): ReviewedPeriod[] {
  const groups = new Map<string, ReviewedJob[]>()
  for (const job of jobs) groups.set(job.period.start, [...(groups.get(job.period.start) ?? []), job])
  return [...groups.values()].map(list => ({ ...list[0].period, jobs: list, total: sumPaid(list) }))
}
