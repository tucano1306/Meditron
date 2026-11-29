// Gastos de gasolina: cada ticket con su fecha, galones, precio y total. Lo
// comparten el servidor y la app.

export const FUEL_LIMITS = {
  total: 5_000,
  gallons: 500,
  price: 50,
  station: 80,
  fuelType: 30,
  note: 200,
  /** Tickets que se devuelven en un mes */
  perMonth: 400,
} as const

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
  note: string | null
  hasReceipt: boolean
}

export interface FuelTotals {
  total: number
  gallons: number
  count: number
}

export interface FuelSummary {
  today: FuelTotals
  /** Semana de lunes a domingo */
  week: FuelTotals
  /** Mes en curso */
  month: FuelTotals
  /** Lunes de la semana en curso (YYYY-MM-DD) */
  weekStart: string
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
