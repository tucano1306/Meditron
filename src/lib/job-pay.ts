// El pago de un trabajo Por Hora por partes, con el mismo esquema del reporte
// de pago de la compañía: las horas (Fixed Base Pay), el driving time (Drive
// Time), la propina que paga ella (Gratuity) y el total del viaje (Trip Total).
//
// `calculatedAmount` es siempre el TOTAL que debe pagar la compañía: las horas
// más el driving time, la propina y lo que falte para llegar a sus horas
// garantizadas. Así las semanas, lo que te deben y los reportes salen bien sin
// sumar nada aparte; la parte de las horas es el total menos esos extras. Sin
// Prisma: lo comparten el servidor y la app.

import { formatHoursHM, formatWorked } from './display'

export type PayPart = 'hours' | 'overtime' | 'drive' | 'gratuity' | 'other'

const PAY_PARTS: readonly PayPart[] = ['hours', 'overtime', 'drive', 'gratuity', 'other']

/** Cómo se llama cada parte en el reporte y qué es, en palabras sencillas */
export const PART_TEXT: Readonly<Record<PayPart, { name: string; help: string }>> = {
  hours: { name: 'Fixed Base Pay', help: 'Horas del trabajo' },
  overtime: { name: 'Overtime Pay', help: 'Horas extra' },
  drive: { name: 'Drive Time', help: 'Tiempo de manejo' },
  gratuity: { name: 'Gratuity', help: 'Propina de la compañía' },
  other: { name: 'Other', help: 'Otros pagos o descuentos' },
}

/** Una línea del reporte de pago de un trabajo Por Hora */
export interface PaidPart {
  part: PayPart
  /** Como sale en el reporte ("3HRS DRIVE TIME", "Fixed Gratuity") */
  label: string
  hours: number | null
  rate: number | null
  amount: number
}

export interface JobPayExtras {
  driveHours?: number | null
  drivePay?: number | null
  gratuity?: number | null
  /** Lo que falta de las horas trabajadas a las garantizadas (null: sin calcular) */
  guaranteePay?: number | null
}

/** Lo que se necesita de un trabajo para ver su pago por partes */
export interface JobPayLike extends JobPayExtras {
  duration: number | null
  calculatedAmount?: number | null
  companyPaid?: number | null
  paidLines?: unknown
}

export const PAY_DETAIL_LIMITS = {
  driveHours: 48,
  /** Líneas de un reporte por trabajo */
  lines: 25,
  label: 40,
  amount: 100_000,
} as const

/** Dos montos iguales (al centavo) */
export const SAME_MONEY = 0.005

export const round2 = (value: number): number => Math.round(value * 100) / 100

/** Driving time + propina de la compañía + garantía de horas: lo que se suma a las horas trabajadas */
export function extrasPay(entry: JobPayExtras): number {
  return round2((entry.drivePay ?? 0) + (entry.gratuity ?? 0) + (entry.guaranteePay ?? 0))
}

/** Lo que pone la compañía cuando el trabajo dura menos que sus horas garantizadas */
export function guaranteeFor(seconds: number | null | undefined, rate: number, minHours: number | null | undefined): number {
  if (!minHours || !seconds || seconds <= 0) return 0
  return round2(Math.max(0, minHours - seconds / 3600) * rate)
}

/** "Garantía de horas, driving time y propina de la compañía": los que hubo en esos trabajos */
export function extrasNames(entries: readonly JobPayExtras[]): string {
  const has = (part: 'guaranteePay' | 'drivePay' | 'gratuity') => entries.some(entry => (entry[part] ?? 0) > 0)
  const names = [has('guaranteePay') && 'garantía de horas', has('drivePay') && 'driving time', has('gratuity') && 'propina de la compañía'].filter((name): name is string => name !== false)
  const text = names.length > 1 ? `${names.slice(0, -1).join(', ')} y ${names[names.length - 1]}` : names[0] ?? 'extras'
  return `${text.charAt(0).toUpperCase()}${text.slice(1)}`
}

/** Horas pagadas × tarifa + driving time + propina de la compañía + garantía de horas */
export function hourlyAmount(seconds: number | null | undefined, rate: number, extras: JobPayExtras): number {
  return (Math.max(0, seconds ?? 0) / 3600) * rate + extrasPay(extras)
}

/**
 * ¿El monto sale de esas horas por la tarifa? Hasta un minuto de pago de
 * diferencia: al editar el horario se quitan los segundos del reloj.
 */
export function isRateAmount(amount: number, seconds: number | null | undefined, rate: number, extras: JobPayExtras = {}): boolean {
  return Math.abs(amount - hourlyAmount(seconds, rate, extras)) < Math.max(0.01, rate / 60)
}

/** ¿El monto guardado es el de la fórmula (no uno puesto a mano)? */
export function followsRate(entry: JobPayLike, rate: number): boolean {
  return entry.calculatedAmount === null || entry.calculatedAmount === undefined
    || isRateAmount(entry.calculatedAmount, entry.duration, rate, entry)
}

/** El total registrado del trabajo */
export function entryTotal(entry: JobPayLike, rate: number): number {
  return entry.calculatedAmount ?? hourlyAmount(entry.duration, rate, entry)
}

/** ¿Tiene algo que desglosar además de las horas? */
export function hasPayDetail(entry: JobPayLike): boolean {
  return extrasPay(entry) > 0 || readPaidParts(entry.paidLines) !== null
}

const finite = (value: unknown, max: number): number | null =>
  typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= max ? value : null

/** Las líneas pagadas guardadas (o que llegan a la API); null si no hay ninguna válida */
export function readPaidParts(json: unknown): PaidPart[] | null {
  if (!Array.isArray(json)) return null
  const lines: PaidPart[] = []
  for (const raw of json.slice(0, PAY_DETAIL_LIMITS.lines)) {
    if (!raw || typeof raw !== 'object') continue
    const item = raw as Record<string, unknown>
    const amount = finite(item.amount, PAY_DETAIL_LIMITS.amount)
    const part = PAY_PARTS.find(p => p === item.part)
    if (amount === null || !part) continue
    const label = typeof item.label === 'string' ? item.label.replaceAll(/\s+/g, ' ').trim().slice(0, PAY_DETAIL_LIMITS.label) : ''
    lines.push({
      part,
      label: label || PART_TEXT[part].name,
      hours: finite(item.hours, 1000),
      rate: finite(item.rate, 10_000),
      amount: round2(amount),
    })
  }
  return lines.length > 0 ? lines : null
}

export function sumParts(lines: readonly Pick<PaidPart, 'amount'>[]): number {
  return round2(lines.reduce((total, line) => total + line.amount, 0))
}

// ── Las filas del desglose ────────────────────────────────────────────────────

/** Un lado de la fila: cuántas horas, a cuánto y el monto */
export interface PartValue {
  hours: number | null
  /** Lo trabajado según el reloj, para mostrarlo igual que él (`hours` va redondeado a 2 decimales) */
  seconds?: number
  rate: number | null
  amount: number
  /** Las horas pagadas traen las garantizadas: lo trabajado (y sus segundos) y lo que puso la compañía */
  guarantee?: { worked: number; seconds?: number; workedPay: number; added: number }
}

export interface PayRow {
  part: PayPart
  /** Lo que tienes registrado (null: nada en esa parte) */
  mine: PartValue | null
  /** Lo que dice el reporte (null: sin reporte, o no pagaron nada de esa parte) */
  paid: PartValue | null
  /** Pagado − registrado; null sin reporte */
  diff: number | null
}

/** Las partes que siempre se ven en una compañía que paga con desglose */
const ALWAYS: readonly PayPart[] = ['hours', 'drive', 'gratuity']

const hoursOf = (seconds: number | null) => round2((seconds ?? 0) / 3600)

/** Lo registrado de cada parte: las horas son el total menos los extras */
export function registeredParts(entry: JobPayLike, rate: number): Partial<Record<PayPart, PartValue>> {
  const base = round2(entryTotal(entry, rate) - extrasPay(entry))
  const driveHours = entry.driveHours ?? 0
  const drivePay = entry.drivePay ?? 0
  const worked = hoursOf(entry.duration)
  const clock = entry.duration == null ? {} : { seconds: entry.duration }
  const added = entry.guaranteePay ?? 0
  // La tarifa solo se muestra si el monto sale de ella (puede estar puesto a mano o traer overtime)
  const shownRate = followsRate(entry, rate) ? rate : null
  return {
    // El reporte pone en la misma línea las horas trabajadas y las garantizadas
    hours: added > 0 && rate > 0
      ? { hours: round2((entry.duration ?? 0) / 3600 + added / rate), rate: shownRate, amount: round2(base + added), guarantee: { worked, ...clock, workedPay: base, added } }
      : { hours: worked, ...clock, rate: shownRate, amount: base },
    ...(drivePay > 0 || driveHours > 0 ? { drive: { hours: driveHours > 0 ? driveHours : null, rate: driveHours > 0 ? round2(drivePay / driveHours) : null, amount: drivePay } } : {}),
    ...((entry.gratuity ?? 0) > 0 ? { gratuity: { hours: null, rate: null, amount: entry.gratuity ?? 0 } } : {}),
  }
}

/** Lo pagado de cada parte: si el reporte trae varias líneas de una, se suman */
export function paidByPart(lines: readonly PaidPart[]): Partial<Record<PayPart, PartValue>> {
  const result: Partial<Record<PayPart, PartValue>> = {}
  for (const line of lines) {
    const seen = result[line.part]
    if (!seen) {
      result[line.part] = { hours: line.hours, rate: line.rate, amount: line.amount }
      continue
    }
    const hours = seen.hours === null && line.hours === null ? null : round2((seen.hours ?? 0) + (line.hours ?? 0))
    result[line.part] = { hours, rate: seen.rate === line.rate ? seen.rate : null, amount: round2(seen.amount + line.amount) }
  }
  return result
}

/**
 * El trabajo con el esquema del reporte, parte por parte. `lines`: lo pagado
 * (por defecto, el reporte guardado en el trabajo; null sin reporte).
 */
export function payRows(entry: JobPayLike, rate: number, lines: readonly PaidPart[] | null = readPaidParts(entry.paidLines)): PayRow[] {
  const mine = registeredParts(entry, rate)
  const paid = lines ? paidByPart(lines) : null
  return PAY_PARTS
    .filter(part => ALWAYS.includes(part) || mine[part] || paid?.[part])
    .map(part => {
      const own = mine[part] ?? null
      const theirs = paid?.[part] ?? null
      return { part, mine: own, paid: theirs, diff: paid ? round2((theirs?.amount ?? 0) - (own?.amount ?? 0)) : null }
    })
}

/** "5h 26m @ $30", "2h 00m", o null si no hay horas que mostrar (en horas y minutos: 5.43h se lee como 5:43; lo tuyo, como su reloj) */
export function partDetail(value: PartValue | null): string | null {
  if (!value || value.hours === null) return null
  const hours = value.seconds === undefined ? formatHoursHM(value.hours) : formatWorked(value.seconds)
  if (value.rate === null) return hours
  return `${hours} @ $${Number.isInteger(value.rate) ? value.rate : value.rate.toFixed(2)}`
}
