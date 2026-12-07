// Gastos de gasolina: cada ticket con su fecha, galones, precio y total. Lo
// comparten el servidor y la app.

import { addDaysToKey, getPayPeriod } from './companies'

export const FUEL_LIMITS = {
  total: 5_000,
  gallons: 500,
  price: 50,
  station: 80,
  fuelType: 30,
  note: 200,
  /** Tickets que se devuelven en un mes */
  perMonth: 400,
  /** Galones que le caben al tanque del vehículo */
  tankMin: 3,
  tankMax: 300,
} as const

/** Hasta dónde puede quedar la aguja en una recarga a medias: de ⅛ a ⅞ del tanque */
export const TANK_LEVELS = [1, 2, 3, 4, 5, 6, 7].map(eighths => eighths / 8)

const LEVEL_GLYPHS = ['⅛', '¼', '⅜', '½', '⅝', '¾', '⅞']

export function isTankLevel(value: unknown): value is number {
  return typeof value === 'number' && TANK_LEVELS.includes(value)
}

/** "⅝" */
export function tankLevelLabel(level: number): string {
  return LEVEL_GLYPHS[Math.round(level * 8) - 1] ?? `${Math.round(level * 100)}%`
}

export interface FuelExpense {
  id: string
  /** YYYY-MM-DD (día en Florida) */
  date: string
  /** HH:MM (24 h) */
  time: string | null
  station: string | null
  gallons: number | null
  pricePerGallon: number | null
  total: number
  fuelType: string | null
  /** Se llenó el tanque (false = recarga a medias) */
  fullTank: boolean
  /** Recarga a medias: hasta dónde quedó la aguja (fracción del tanque); null si no se sabe */
  tankLevel: number | null
  note: string | null
  hasReceipt: boolean
  /** Vehículo al que se le echó (null si no tiene vehículos registrados) */
  vehicleId: string | null
}

/** El tanque del vehículo en uso */
export interface TankInfo {
  /** Galones que le caben; null si no lo ha dicho */
  gallons: number | null
  /** Lo más que se le ha echado de una vez (para avisar si el tamaño no cuadra) */
  largestFill: number | null
  /** "Chevrolet Suburban 2021" (null si no registró marca ni modelo) */
  vehicle: string | null
  /** Vehículos que tiene en la lista (sin los que ya no usa) */
  vehicles: number
}

export interface FuelTotals {
  total: number
  gallons: number
  count: number
}

/** La gasolina de un periodo frente a lo que ganaste en él (Por Pago y Por Hora) */
export interface FuelBalance extends FuelTotals {
  earned: number
  /** Lo que las compañías te pagaron para gasolina en esos días (Fuel Surcharge, TMP Fuel) */
  fuelBack: number
}

const cents = (n: number) => Math.round(n * 100) / 100

/** Gasolina frente a lo ganado, restando lo que te pagan para ella */
export interface FuelNet {
  /** Lo que te pagan para gasolina que se restó del gasto (no pasa de lo gastado) */
  fuelBack: number
  /** Gasto real: lo gastado menos eso */
  net: number
  /** Lo ganado sin eso (lo que sobre de lo que te pagan para gasolina sí cuenta) */
  earned: number
  /** % de lo ganado que se llevó la gasolina (null si no ganaste nada) */
  share: number | null
  /** Sin subsidio: % de todo lo ganado que se llevó la gasolina entera (null si no ganaste nada) */
  grossShare: number | null
}

/** % que es `part` de `whole`, con un decimal (null si `whole` no es positivo) */
export function percentOf(part: number, whole: number): number | null {
  return whole > 0 ? Math.round((part / whole) * 1000) / 10 : null
}

/**
 * Lo que la compañía paga para la gasolina (Fuel Surcharge, TMP Fuel) se resta
 * del gasto en vez de contarse como ganancia, sin pasar de lo gastado. Lo que te
 * queda (ganado − gastado) no cambia.
 */
export function fuelNetOf(cost: number, earned: number, fuelBack: number): FuelNet {
  const back = cents(Math.min(Math.max(0, fuelBack), Math.max(0, cost)))
  const net = cents(cost - back)
  const left = cents(earned - back)
  return { fuelBack: back, net, earned: left, share: percentOf(net, left), grossShare: percentOf(cost, earned) }
}

export interface FuelSummary {
  today: FuelBalance
  /** Semana de lunes a domingo */
  week: FuelBalance
  /** Mes en curso */
  month: FuelBalance
  /** Lunes de la semana en curso (YYYY-MM-DD) */
  weekStart: string
}

/** Ver el gasto por día, por semana (lunes a domingo) o por mes */
export type FuelPeriod = 'day' | 'week' | 'month'

export const FUEL_PERIODS: readonly { value: FuelPeriod; label: string }[] = [
  { value: 'day', label: 'Día' },
  { value: 'week', label: 'Semana' },
  { value: 'month', label: 'Mes' },
]

export function isFuelPeriod(value: unknown): value is FuelPeriod {
  return value === 'day' || value === 'week' || value === 'month'
}

/** Primer y último día (inclusive) del periodo que contiene ese día */
export function fuelRange(period: FuelPeriod, day: string): { start: string; end: string } {
  if (period === 'day') return { start: day, end: day }
  if (period === 'week') return getPayPeriod(day, 1)
  const month = monthOf(day)
  return { start: `${month}-01`, end: addDaysToKey(`${shiftMonth(month, 1)}-01`, -1) }
}

/** Hoy, la semana (lunes a domingo) y el mes de ese día, y de cuándo a cuándo van entre los tres */
export function currentPeriods(today: string) {
  const week = fuelRange('week', today)
  const month = fuelRange('month', today)
  return {
    today: { start: today, end: today },
    week,
    month,
    from: week.start < month.start ? week.start : month.start,
    to: week.end > month.end ? week.end : month.end,
  }
}

/** Un día del periodo anterior (-1) o siguiente (+1) */
export function shiftFuelPeriod(period: FuelPeriod, day: string, delta: number): string {
  if (period === 'day') return addDaysToKey(day, delta)
  if (period === 'week') return addDaysToKey(fuelRange('week', day).start, 7 * delta)
  return `${shiftMonth(monthOf(day), delta)}-01`
}

/** La gasolina de un periodo con lo que te pagan para ella ya restado */
export function fuelBalanceNet(balance: Pick<FuelBalance, 'total' | 'earned' | 'fuelBack'>): FuelNet {
  return fuelNetOf(balance.total, balance.earned, balance.fuelBack)
}

/**
 * Lo ganado que se compara con la gasolina sigue la vista "Con / Sin propina
 * cash" de la app: `tips=with|without` en la URL. Sin el parámetro cuenta la
 * propina, como antes.
 */
export function tipsParam(withTips: boolean): string {
  return `tips=${withTips ? 'with' : 'without'}`
}

export function withTipsFrom(params: URLSearchParams): boolean {
  return params.get('tips') !== 'without'
}

/** "2026-11" */
export const MONTH_KEY = /^\d{4}-(0[1-9]|1[0-2])$/

export function monthOf(dateKey: string): string {
  return dateKey.slice(0, 7)
}

export function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split('-').map(Number)
  const date = new Date(Date.UTC(y, m - 1 + delta, 1))
  return date.toISOString().slice(0, 7)
}

const MONTH_NAMES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre']

/** "noviembre 2026" */
export function monthLabel(month: string): string {
  const [y, m] = month.split('-').map(Number)
  return `${MONTH_NAMES[m - 1]} ${y}`
}

/**
 * ¿Cuadran galones × precio con el total? Los tickets redondean, así que se
 * acepta una diferencia pequeña. null si falta algún dato.
 */
export function fuelAddsUp(expense: Pick<FuelExpense, 'gallons' | 'pricePerGallon' | 'total'>): boolean | null {
  if (expense.gallons === null || expense.pricePerGallon === null) return null
  const computed = expense.gallons * expense.pricePerGallon
  return Math.abs(computed - expense.total) <= Math.max(0.05, expense.total * 0.01)
}

export function emptyTotals(): FuelTotals {
  return { total: 0, gallons: 0, count: 0 }
}

/** "$3.459/gal" */
export function pricePerGallonLabel(price: number): string {
  return `$${price.toFixed(3)}/gal`
}

/** "12.48 gal" */
export function gallonsLabel(gallons: number): string {
  return `${Number(gallons.toFixed(3)).toLocaleString('en-US', { maximumFractionDigits: 3 })} gal`
}
