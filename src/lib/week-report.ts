// Reporte de la semana (lunes a domingo) de Por Pago: lo ganado en los
// trabajos cerrados, los gastos del viaje (tolls, parking, misceláneos) con lo
// que te pagan de ellos, el parking fijo de las compañías que pagan siempre lo
// mismo (lo que sobra se suma a lo ganado) y los gastos personales. Lo
// comparten el servidor y la app.

import { JOB_EXTRAS, isJobCounted, jobPay, jobRefunds, type JobExtraKey, type PaymentJob } from './payment-jobs'
import { tripExpensesOf } from './trip-expenses'
import type { PersonalTotals } from './personal-expenses'

const cents = (value: number) => Math.round(value * 100) / 100

/** Un gasto del viaje en la semana: lo que gastaste y lo que te pagan de eso */
export interface ExpenseLine {
  spent: number
  back: number
  /** Lo que te pagan de más (el parking fijo cuando pagaste menos): se suma a lo ganado */
  extra: number
}

/** Compañía que paga un parking fijo por trabajo: lo que gastaste contra lo que te paga */
export interface ParkingDeal {
  companyId: string
  name: string
  color: string
  /** Lo que paga por cada trabajo con parking */
  allowance: number
  /** Trabajos con parking */
  jobs: number
  spent: number
  /** allowance × jobs */
  paid: number
  /** Lo que sobró en los trabajos donde pagaste menos del fijo (va a lo ganado) */
  extra: number
  /** Lo que faltó en los trabajos donde pagaste más del fijo */
  short: number
}

export interface WeekReport {
  /** Lunes y domingo de la semana (YYYY-MM-DD) */
  start: string
  end: string
  today: string
  /** Trabajos cerrados */
  jobs: number
  /** Pagos sin lo que te devuelven */
  pay: number
  /** Propinas cash */
  tips: number
  lines: Record<JobExtraKey, ExpenseLine>
  /** Misceláneos del negocio anotados aparte (ya van en lines.misc.spent) */
  miscOutside: number
  parking: ParkingDeal[]
  personal: PersonalTotals
  /** Gastos personales de la semana anterior */
  previousPersonal: PersonalTotals
}

/** Parking fijo de una compañía */
export interface ParkingAllowance {
  readonly name: string
  readonly color: string
  readonly allowance: number
}

type ReportJob = Pick<PaymentJob, JobExtraKey | 'amount' | 'tip' | 'fare' | 'company' | 'companyId' | 'closedAt'>

/**
 * Los gastos del viaje de unos trabajos: lo gastado y lo que te pagan. En las
 * compañías con parking fijo, cada trabajo con parking te paga ese fijo
 * (gastes más o menos) en vez de lo que gastaste: si pagaste menos, lo que
 * sobra va a lo ganado (`extra`); si pagaste más, lo que falta queda en el
 * parking. `miscOutside`: misceláneos del negocio anotados aparte (gastados,
 * nadie los paga).
 */
export function tripLinesOf(
  jobs: readonly ReportJob[],
  allowances: ReadonlyMap<string, ParkingAllowance>,
  miscOutside = 0,
): { lines: Record<JobExtraKey, ExpenseLine>; parking: ParkingDeal[]; miscOutside: number } {
  const lines = Object.fromEntries(JOB_EXTRAS.map(({ key }) => [key, { spent: 0, back: 0, extra: 0 }])) as Record<JobExtraKey, ExpenseLine>
  lines.misc.spent = cents(miscOutside)
  const deals = new Map<string, ParkingDeal>()
  for (const job of jobs) {
    if (!isJobCounted(job)) continue
    const spent = tripExpensesOf(job)
    const back = jobRefunds(job)
    const fixed = job.companyId ? allowances.get(job.companyId) : undefined
    if (fixed && job.companyId && spent.parking > 0) {
      back.parking = fixed.allowance
      const extra = Math.max(0, cents(fixed.allowance - spent.parking))
      const short = Math.max(0, cents(spent.parking - fixed.allowance))
      lines.parking.extra = cents(lines.parking.extra + extra)
      const deal = deals.get(job.companyId) ?? { companyId: job.companyId, name: fixed.name, color: fixed.color, allowance: fixed.allowance, jobs: 0, spent: 0, paid: 0, extra: 0, short: 0 }
      deal.jobs += 1
      deal.spent = cents(deal.spent + spent.parking)
      deal.paid = cents(deal.paid + fixed.allowance)
      deal.extra = cents(deal.extra + extra)
      deal.short = cents(deal.short + short)
      deals.set(job.companyId, deal)
    }
    for (const { key } of JOB_EXTRAS) {
      lines[key].spent = cents(lines[key].spent + spent[key])
      lines[key].back = cents(lines[key].back + back[key])
    }
  }
  return { lines, parking: [...deals.values()], miscOutside: cents(miscOutside) }
}

/** Lo ganado de unos trabajos cerrados: pagos (sin lo que te devuelven) y propinas */
export function earnedOf(jobs: readonly ReportJob[]): { jobs: number; pay: number; tips: number } {
  const counted = jobs.filter(isJobCounted)
  return {
    jobs: counted.length,
    pay: cents(counted.reduce((sum, job) => sum + jobPay(job), 0)),
    tips: cents(counted.reduce((sum, job) => sum + job.tip, 0)),
  }
}

/**
 * Lo que te pagan menos lo que gastaste en un gasto del viaje (+ ganas, − pierdes),
 * sin lo que sobra del parking fijo: eso ya va en lo ganado
 */
export function lineResult(line: ExpenseLine): number {
  return cents(line.back - line.spent - line.extra)
}

/**
 * Las cuentas de la semana como se ven en la app (con o sin la propina cash).
 * Lo ganado trae lo que sobró del parking fijo (`extra`).
 */
export function weekNet(report: Pick<WeekReport, 'pay' | 'tips' | 'lines' | 'personal'>, withTips: boolean) {
  const extra = cents(JOB_EXTRAS.reduce((sum, { key }) => sum + report.lines[key].extra, 0))
  const pay = cents(report.pay + (withTips ? report.tips : 0))
  const earned = cents(pay + extra)
  const trip = cents(JOB_EXTRAS.reduce((sum, { key }) => sum + lineResult(report.lines[key]), 0))
  const kept = cents(earned + trip - report.personal.total)
  return { pay, extra, earned, trip, personal: report.personal.total, kept }
}
