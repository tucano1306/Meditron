// Lo que llevas para cobrar de una compañía: los trabajos que ya se cotejaron
// con su reporte de pago, con el monto de la hoja y lo que no cumple lo
// acordado. Sin Prisma: lo comparten el servidor y la app.

import { round2 } from './job-pay'
import type { FaultKind, PayFault } from './pay-faults'
import type { Comparison, ReportTrip } from './payroll-report'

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
  /** El último ticket con el que se pidió su revisión */
  ticket: number | null
  /** De lo que no cumple, lo que se pidió con ese ticket según quedó anotado en el trabajo (null: no se sabe) */
  askedKinds: FaultKind[] | null
  /** Capturas del GPS guardadas en el trabajo */
  gpsPhotos: number
  /** Fotos de su hoja del reporte de pago: sin ella no se marca cobrado */
  sheetPhotos: number
  /** Cuándo se envió por correo por última vez */
  emailedAt: string | null
  /** Periodo de pago en el que cae */
  period: { start: string; end: string }
  /** Ya se cotejó con el reporte de pago */
  reviewed: boolean
  /** Ya lo marcaste como cobrado */
  collected: boolean
}

/** La revisión de un trabajo ya cotejado con el reporte de pago, como quedó guardada */
export interface SavedReview {
  /** Lo que se leyó de su hoja, rehecho con lo que se guardó de cada parte */
  trip: ReportTrip
  /** Lo tuyo frente a la hoja, con la misma cuenta de la revisión del reporte */
  comparison: Comparison
  /** Cuándo se cotejó */
  reconciledAt: string
  /** La compañía ya lo corrigió: lo que dice esta hoja ya no cuenta */
  resolved: boolean
  /** Ya pediste que lo revisen y no se ha resuelto */
  asked: boolean
  /** El último ticket con el que se pidió su revisión */
  ticket: number | null
}

/** Trabajos de antes a los que les falta algo de lo acordado con la compañía */
export interface UnfilledPay {
  /** Por cobrar, sin la propina del vehículo, el driving time de su nota o las horas garantizadas */
  count: number
  amount: number
  /** Ya cobrados o cotejados, sin la garantía de horas */
  settled: number
  /** De los que están por cobrar: la propina que falta es igual a la que tienen en cash (puede ser la misma) */
  cashTips: { id: string; jobNumber: string | null; date: string; amount: number }[]
}

/** Un correo enviado para pedir que revisen un pago */
export interface ReviewTicketInfo {
  number: number
  /** Lo que se pidió, en dólares */
  missing: number
  sentAt: string
  jobs: { id: string; jobNumber: string | null; date: string }[]
  /** Falta que la compañía corrija alguno de sus trabajos */
  pending: boolean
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
  unfilled: UnfilledPay
  /** Los correos de revisión enviados, del más nuevo al más viejo */
  tickets: ReviewTicketInfo[]
}

/** Algo que la app no ve y que pides revisar con tus palabras */
export interface OtherFault {
  /** Lo que escribiste (en español o como sea) */
  text: string
  /** Lo que falta según tú; 0 si no lo sabes */
  missing: number
  /** Lo mismo en inglés, como va en el correo */
  english?: string
}

/** Qué fallas de un trabajo se piden revisar */
export interface ReviewRequest {
  jobId: string
  kinds: FaultKind[]
  other?: OtherFault
}

export const OTHER_TEXT_LIMIT = 600
export const OTHER_MAX_MISSING = 9999

/** Lo que se puede escribir a mano en el correo de revisión (va en inglés) */
export interface ReviewTexts {
  subject: string
  /** El saludo y el mensaje, antes de los trabajos */
  opening: string
  /** El agradecimiento y la despedida, antes de la firma */
  closing: string
}

export const REVIEW_TEXT_LIMITS: Readonly<Record<keyof ReviewTexts, number>> = { subject: 200, opening: 2000, closing: 1000 }
export const REVIEW_TEXT_KEYS: readonly (keyof ReviewTexts)[] = ['subject', 'opening', 'closing']
export const MAX_TICKET = 999_999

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
