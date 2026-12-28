// Trabajos del modo "Por pago": cada trabajo tiene tiempo, pago, propina, cómo
// se cobró y si ya se cobró. Lo comparten el servidor y la app.

import type { JobFareInfo } from './fare-share'
import type { PayCompanyType } from './pay-companies'
import type { PayScheduleVersion } from './pay-schedule'

export type PaymentMethod = 'cash' | 'zelle' | 'card' | 'check' | 'transfer' | 'app' | 'other'
export type PaymentStatus = 'paid' | 'pending'

export const PAYMENT_METHODS: { value: PaymentMethod; label: string }[] = [
  { value: 'cash', label: 'Efectivo' },
  { value: 'zelle', label: 'Zelle' },
  { value: 'card', label: 'Tarjeta' },
  { value: 'check', label: 'Cheque' },
  { value: 'transfer', label: 'Transferencia' },
  { value: 'app', label: 'App' },
  { value: 'other', label: 'Otro' },
]

/** Clave de los trabajos sin forma de pago (ni la de su compañía) en «Cómo te pagan» */
export const NO_PAYMENT_METHOD = 'none'

export const VEHICLES: { value: string; label: string }[] = [
  { value: 'suburban', label: 'Suburban' },
  { value: 'sprinter', label: 'Sprinter' },
  { value: 'mini-bus', label: 'Mini Bus' },
  { value: 'motorcoach', label: 'Motorcoach' },
]

/** Los que se eligen en un trabajo de Por Hora */
export const HOURLY_VEHICLES = VEHICLES.filter(v => v.value !== 'suburban')

/** Gastos del viaje que pagas tú y la compañía te devuelve aparte del pago */
export type JobExtraKey = 'tolls' | 'parking' | 'misc'

export const JOB_EXTRAS: readonly { key: JobExtraKey; label: string }[] = [
  { key: 'tolls', label: 'Tolls' },
  { key: 'parking', label: 'Parking' },
  { key: 'misc', label: 'Misceláneos' },
]

/** Lo que hace falta de un trabajo para saber cuánto dejó */
export type JobMoney = Pick<PaymentJob, 'amount' | 'tip'> & Partial<Pick<PaymentJob, JobExtraKey>> & {
  fare?: Pick<JobFareInfo, 'refunds'> | null
  /** Su compañía: dice si la propina la paga ella (total del día) o es cash del cliente */
  company?: { payType?: string } | null
}

const cents = (value: number) => Math.round(value * 100) / 100
const sumExtras = (values: Partial<Record<JobExtraKey, number>> | null | undefined) => (values?.tolls ?? 0) + (values?.parking ?? 0) + (values?.misc ?? 0)

/**
 * Tolls, parking y misceláneos del trabajo: los pagas tú y te los devuelven.
 * Los anotados aparte y los que vienen en la tarifa del viaje (% del viaje).
 */
export function jobRefunds(job: JobMoney): Record<JobExtraKey, number> {
  const fare = job.fare?.refunds
  return {
    tolls: cents((job.tolls ?? 0) + (fare?.tolls ?? 0)),
    parking: cents((job.parking ?? 0) + (fare?.parking ?? 0)),
    misc: cents((job.misc ?? 0) + (fare?.misc ?? 0)),
  }
}

/** Lo que suman los gastos del viaje que te devuelven (no son ganancia) */
export function jobExtras(job: JobMoney): number {
  return cents(sumExtras(jobRefunds(job)))
}

/** El pago sin lo que te devuelven (en las de % del viaje la tarifa los trae dentro) */
export function jobPay(job: JobMoney): number {
  return Math.max(0, cents(job.amount - sumExtras(job.fare?.refunds)))
}

export function isPaymentMethod(value: unknown): value is PaymentMethod {
  return PAYMENT_METHODS.some(m => m.value === value)
}

export function methodLabel(value: string | null | undefined): string | null {
  return PAYMENT_METHODS.find(m => m.value === value)?.label ?? null
}

export function vehicleLabel(value: string | null | undefined): string | null {
  if (!value) return null
  return VEHICLES.find(v => v.value === value)?.label ?? value
}

/** Tipo de vehículo escrito a mano: sin espacios de más; el de la lista si es uno de ellos */
export function vehicleValueOf(text: string): string {
  const clean = text.trim().replace(/\s+/g, ' ')
  const known = VEHICLES.find(v => v.value === clean.toLowerCase() || v.label.toLowerCase() === clean.toLowerCase())
  return known?.value ?? clean
}

/**
 * Los tipos de vehículo para elegir: los de la lista, los que el chofer
 * escribió antes y el del trabajo (si no está en ninguno), sin repetir.
 */
export function vehicleOptions(custom: readonly string[], current?: string | null): { value: string; label: string }[] {
  const options = [...VEHICLES]
  const seen = new Set(options.map(o => o.label.toLowerCase()))
  for (const value of [...custom, current ?? '']) {
    const label = vehicleLabel(value)
    if (!label || seen.has(label.toLowerCase())) continue
    seen.add(label.toLowerCase())
    options.push({ value, label })
  }
  return options
}

/** Trabajo terminado, como lo devuelve la API */
export interface PaymentJob {
  id: string
  /** YYYY-MM-DD (día en Florida) */
  date: string
  startTime: string
  endTime: string
  /** Segundos */
  duration: number
  amount: number
  tip: number
  /** Gastos del viaje que la compañía devuelve (en las de % del viaje van en la tarifa) */
  tolls: number
  parking: number
  misc: number
  client: string | null
  jobNumber: string | null
  vehicle: string | null
  notes: string | null
  paymentMethod: PaymentMethod | null
  paymentStatus: PaymentStatus
  paidAt: string | null
  /** Pago anotado con el que se cobró (null: se marcó cobrado sin anotar un pago) */
  jobPaymentId: string | null
  companyId: string | null
  /** Compañía que paga el trabajo (ver pay-companies) */
  company: JobCompany | null
  /** El pago lo pone la compañía (paga por día): un solo pago por día */
  autoPay: boolean
  /** Ruta del viaje (compañías con trackTrip) */
  tripFrom: string | null
  tripTo: string | null
  tripMiles: number | null
  tripMinutes: number | null
  /** Las millas y el tiempo son de ida y vuelta */
  tripRoundTrip: boolean
  tripPhotoCount: number
  /** Última vez que se envió por correo (p. ej. a la oficina) y a quién */
  emailedAt: string | null
  emailedTo: string | null
  /** Cuándo el chofer cerró el trabajo (terminado); null = en curso */
  closedAt: string | null
  /** La salida todavía no llegaba al guardarlo: se pone al tocar «Terminar trabajo» */
  endPending: boolean
  /** Tarifa del viaje y pago (compañías que pagan un % de cada viaje) */
  fare: JobFareInfo | null
  /**
   * Los viajes con este cliente (por el nombre del pasajero o por la misma
   * casa) en su compañía, contando este: las estrellas de la tarjeta. Solo
   * viene en las listas y solo si son 2 o más (ver repeat-clients)
   */
  clientTrips?: number
  /**
   * En cuántos de esos viajes te dio propina y cuánto en total, contando este
   * (solo si te dio): lo dicen el detalle y el historial. La marca verde de la
   * tarjeta es la propina de este viaje (`tip`)
   */
  clientTips?: number
  clientTipTotal?: number
}

/** El trabajo sigue: la salida que tiene es la que propuso la app */
export function isEndPending(job: Pick<PaymentJob, 'endPending' | 'closedAt'>): boolean {
  return job.endPending && job.closedAt === null
}

/** Hasta cuándo un trabajo sin terminar cuenta como el que corre ahora */
const RUNNING_FOR_MS = 24 * 3600_000

/**
 * El trabajo corre ahora mismo: empezó hace menos de 24 h y sigue sin
 * terminar (la salida es la que propuso la app). Uno más viejo sin cerrar se
 * quedó así: no es el de ahora
 */
export function isRunningNow(job: Pick<PaymentJob, 'endPending' | 'closedAt' | 'startTime'>, now: number): boolean {
  const since = now - Date.parse(job.startTime)
  return isEndPending(job) && since >= -60_000 && since < RUNNING_FOR_MS
}

/** Del trabajo más nuevo al más viejo: por día y, el mismo día, por la hora en que empezó */
export function newestJobFirst(a: Pick<PaymentJob, 'id' | 'date' | 'startTime'>, b: Pick<PaymentJob, 'id' | 'date' | 'startTime'>): number {
  return b.date.localeCompare(a.date)
    || (Date.parse(b.startTime) || 0) - (Date.parse(a.startTime) || 0)
    || b.id.localeCompare(a.id)
}

/** Solo los trabajos cerrados entran en las cuentas (ganado, por cobrar, gastos, gasolina) */
export function isJobCounted(job: Pick<PaymentJob, 'closedAt'>): boolean {
  return job.closedAt !== null
}

export interface JobCompany {
  name: string
  color: string
  payType: PayCompanyType
  /** Frecuencia de pago (vacío = sin fecha fija) */
  paySchedules?: PayScheduleVersion[]
}

/** Lo ganado: pago + propina. Los tolls, parking y misceláneos no: te los devuelven */
export function jobEarned(job: JobMoney): number {
  return cents(jobPay(job) + job.tip)
}

/** Todo lo que te pagan por el trabajo: lo ganado + lo que te devuelven (lo que se cobra) */
export function jobTotal(job: JobMoney): number {
  return cents(job.amount + job.tip + sumExtras(job))
}

/**
 * La propina la paga la compañía junto con el pago (como Lyft: va dentro del
 * total del día que te deposita). En las demás es la propina cash del cliente
 */
export function tipPaidByCompany(job: Pick<JobMoney, 'company'>): boolean {
  return job.company?.payType === 'daily_total'
}

/** La propina que te debe la compañía (total del día); 0 si es cash del cliente */
export function companyTip(job: Pick<JobMoney, 'tip' | 'company'>): number {
  return tipPaidByCompany(job) ? job.tip : 0
}

/**
 * Lo que te debe la compañía por el trabajo: el pago + lo que te devuelven (+ la
 * propina si la paga ella). La propina cash no: ya la tienes
 */
export function jobOwed(job: JobMoney): number {
  return cents(job.amount + sumExtras(job) + companyTip(job))
}

/** Lo ganado por hora (pago + propina) */
export function ratePerHour(earned: number, seconds: number): number {
  return seconds > 0 ? earned / (seconds / 3600) : 0
}

/**
 * Lo ganado en un trabajo como se ve en la app: con la propina cash o solo el
 * pago (vista "Con / Sin propina"). La propina que paga la compañía (total del
 * día) no es cash: va siempre
 */
export function viewEarned(job: JobMoney, withTips: boolean): number {
  return withTips ? jobEarned(job) : cents(jobPay(job) + companyTip(job))
}

/** Lo ganado de unos totales y lo ganado por hora, como se ve en la app (vista "Con / Sin propina") */
export function viewTotals(totals: Pick<JobTotals, 'earned' | 'amount' | 'rate' | 'seconds' | 'companyTips'>, withTips: boolean): { earned: number; rate: number } {
  if (withTips) return { earned: totals.earned, rate: totals.rate }
  const earned = cents(totals.amount + (totals.companyTips ?? 0))
  return { earned, rate: ratePerHour(earned, totals.seconds) }
}

/** Nombre del trabajo para mostrar: cliente, pasajero, compañía, número o "Trabajo" */
export function jobTitle(job: Pick<PaymentJob, 'client' | 'jobNumber'> & {
  company?: (Pick<JobCompany, 'name'> & { payType?: string }) | null
  fare?: Pick<JobFareInfo, 'passenger'> | null
}): string {
  // Compañía de «Total del día» (como Lyft): el registro es lo de todo un día
  if (job.company?.payType === 'daily_total' && !job.client) return 'Total del día'
  return job.client || job.fare?.passenger || job.company?.name || (job.jobNumber ? `Trabajo #${job.jobNumber}` : 'Trabajo')
}

/** Registro de un día que la compañía ya pagó en otro registro: suma horas, no dinero */
export function isCoveredByDayPay(job: Pick<PaymentJob, 'autoPay' | 'amount'>): boolean {
  return job.autoPay && job.amount === 0
}

export interface JobTotals {
  count: number
  seconds: number
  /** Pagos sin lo que te devuelven */
  amount: number
  tips: number
  /** De esas propinas, las que paga la compañía con el pago (total del día): no son cash */
  companyTips?: number
  /** Tolls, parking y misceláneos que te devuelven (no son ganancia) */
  extras: number
  /** Pagos + propinas */
  earned: number
  /** Lo ganado + lo que te devuelven */
  total: number
  /** Lo ganado por hora */
  rate: number
  /** Lo que falta por cobrar: pagos + lo que te devuelven, sin las propinas cash */
  pending: number
  pendingCount: number
}

/** Lo que hace falta de un trabajo para sumarlo (el trabajo entero o solo sus cifras) */
export type CountableJob = JobMoney & Pick<PaymentJob, 'closedAt' | 'duration' | 'paymentStatus'>

/** Lo que suman los trabajos cerrados (los en curso no cuentan hasta que se cierren) */
export function summarizeJobs(jobs: readonly CountableJob[]): JobTotals {
  const totals = jobs.filter(isJobCounted).reduce(
    (acc, job) => {
      acc.count += 1
      acc.seconds += job.duration
      acc.amount += jobPay(job)
      acc.tips += job.tip
      acc.companyTips += companyTip(job)
      acc.extras += jobExtras(job)
      if (job.paymentStatus === 'pending') {
        acc.pending += jobOwed(job)
        acc.pendingCount += 1
      }
      return acc
    },
    { count: 0, seconds: 0, amount: 0, tips: 0, companyTips: 0, extras: 0, earned: 0, total: 0, rate: 0, pending: 0, pendingCount: 0 }
  )
  totals.amount = cents(totals.amount)
  totals.tips = cents(totals.tips)
  totals.companyTips = cents(totals.companyTips)
  totals.extras = cents(totals.extras)
  totals.pending = cents(totals.pending)
  totals.earned = cents(totals.amount + totals.tips)
  totals.total = cents(totals.earned + totals.extras)
  totals.rate = ratePerHour(totals.earned, totals.seconds)
  return totals
}
