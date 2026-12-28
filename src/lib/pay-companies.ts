// Compañías del modo "Por pago": quién te paga y cómo. Un monto fijo por día
// (sin importar las horas ni cuántos registros hagas ese día), un monto fijo
// por trabajo, lo que toque cada vez o el total de cada día (como Lyft: cada
// viaje paga distinto y se anota lo que se hizo en el día). Lo comparten el
// servidor y la app.

import type { PaymentMethod } from './payment-jobs'
import type { FareSettings } from './fare-share'
import type { PayScheduleVersion } from './pay-schedule'

export type PayCompanyType = 'per_day' | 'per_job' | 'variable' | 'daily_total' | 'fare_share'

export const PAY_COMPANY_TYPES: { value: PayCompanyType; label: string; help: string }[] = [
  { value: 'per_day', label: 'Por día', help: 'Un monto fijo por cada día que trabajas, sin importar las horas' },
  { value: 'per_job', label: 'Por trabajo', help: 'Un monto fijo por cada trabajo o viaje' },
  { value: 'variable', label: 'Variable', help: 'Cada trabajo paga distinto: lo anotas al terminar' },
  { value: 'daily_total', label: 'Total del día', help: 'Cada viaje paga distinto (como Lyft o Uber): al final del día anotas el total que hiciste' },
  { value: 'fare_share', label: '% del viaje', help: 'Te mandan cada viaje con su tarifa y te pagan un porcentaje. Subes la captura del trabajo y luego el reporte de pago.' },
]

export const MAX_PAY_COMPANIES = 30

export interface PayCompany {
  id: string
  name: string
  color: string
  payType: PayCompanyType
  /** Lo que paga por día o por trabajo; null si es variable, total del día o % del viaje */
  rate: number | null
  /** Cómo suele pagar, para proponerlo al guardar */
  paymentMethod: PaymentMethod | null
  /** Paga después: los trabajos quedan "por cobrar" hasta que paga */
  paysLater: boolean
  /** Frecuencia de pago por versiones (vacío = sin fecha fija) */
  paySchedules: PayScheduleVersion[]
  /** Ruta de cada trabajo: recogida (A), destino (B), millas, tiempo y capturas del GPS */
  trackTrip: boolean
  /** El chofer anota el Trip del tablero de cada jornada (paga su gasolina); se pide al ponerse on/off duty */
  tripMeter: boolean
  /** Parking que paga por cada trabajo con parking, gastes lo que gastes (null: te devuelve lo que gastaste) */
  parkingAllowance: number | null
  /** Usa el cronómetro; apagado, cada trabajo se anota a mano (hora y pago) */
  timerEnabled: boolean
  /** Paga un % de cada viaje: tu caso (chofer o dueño) y los porcentajes; null en los demás tipos */
  fare: FareSettings | null
  archived: boolean
  /**
   * Lo que ya te debe (pago + propinas). Con frecuencia de pago, solo lo de
   * periodos que ya terminaron; lo del periodo en curso va en `upcoming`.
   */
  pending: number
  pendingCount: number
  /** Días distintos con algo por cobrar */
  pendingDays: number
  /** Día más antiguo por cobrar (YYYY-MM-DD) */
  pendingSince: string | null
  /** Por cobrar del periodo de pago en curso (todavía no se debe) */
  upcoming: number
  upcomingCount: number
  /** Trabajos registrados con ella */
  jobCount: number
}

export function isPayCompanyType(value: unknown): value is PayCompanyType {
  return PAY_COMPANY_TYPES.some(t => t.value === value)
}

/** "$200", "$87.50", "$1,200" */
export function shortMoney(value: number): string {
  return `$${value.toLocaleString('en-US', { minimumFractionDigits: value % 1 === 0 ? 0 : 2, maximumFractionDigits: 2 })}`
}

/** "$200 por día", "$80 por trabajo", "Pago variable", "Total del día", "% de cada viaje" */
export function describePay(company: Pick<PayCompany, 'payType' | 'rate'>): string {
  if (company.payType === 'fare_share') return '% de cada viaje'
  if (company.payType === 'daily_total') return 'Total del día'
  if (company.payType === 'variable' || !company.rate) return 'Pago variable'
  return `${shortMoney(company.rate)} por ${company.payType === 'per_day' ? 'día' : 'trabajo'}`
}

/** Paga un monto fijo por día: el pago se pone solo, una vez por día */
export function paysPerDay(company: Pick<PayCompany, 'payType' | 'rate'> | null | undefined): boolean {
  return company?.payType === 'per_day' && Boolean(company.rate && company.rate > 0)
}

/** Monto que se propone al anotar un trabajo con esa compañía */
export function suggestedAmount(company: Pick<PayCompany, 'payType' | 'rate'> | null | undefined): number | null {
  if (!company || !hasRate(company.payType) || !company.rate) return null
  return company.rate
}

/** Tiene un monto fijo (por día o por trabajo); las demás no guardan tarifa */
export function hasRate(payType: PayCompanyType | string | null | undefined): boolean {
  return payType === 'per_day' || payType === 'per_job'
}

/**
 * Se anota el total de cada día (como Lyft): un solo registro por día con lo
 * que se hizo, sin cronómetro ni ruta por viaje
 */
export function paysDailyTotal(company: Pick<PayCompany, 'payType'> | null | undefined): boolean {
  return company?.payType === 'daily_total'
}

/** Lo que se cobra se cuenta por días (paga por día o se anota el total del día), no por trabajos */
export function countsDays(payType: PayCompanyType | string | null | undefined): boolean {
  return payType === 'per_day' || payType === 'daily_total'
}

/** Paga un % de cada viaje: el pago sale de la captura del trabajo */
export function paysFareShare(company: Pick<PayCompany, 'payType'> | null | undefined): boolean {
  return company?.payType === 'fare_share'
}

/** "1 día", "3 trabajos" */
export function countLabel(count: number, perDay: boolean): string {
  if (perDay) return `${count} ${count === 1 ? 'día' : 'días'}`
  return `${count} ${count === 1 ? 'trabajo' : 'trabajos'}`
}
