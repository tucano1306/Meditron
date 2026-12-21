// Compañías y esquemas de pago.
//
// Cada usuario configura sus compañías (empleadores): qué datos registra por
// trabajo, en qué día empieza su semana de pago y cómo se le paga. El esquema de
// pago se guarda por versiones con fecha de vigencia (PayRule), así un cambio de
// tarifa no altera las semanas ya cobradas.
//
// Este módulo no usa Prisma: lo comparten el backend y el frontend.

import { addDaysToKey, dateKeyToUTC, toDateKey, weekContaining, type DateRange } from './date-keys'
import { capitalize, payFrequencyOf, payPeriodOf, periodWords, workWeekOf, type PayScheduleVersion } from './pay-schedule'
import { formatRange } from './display'
import type { VehicleGratuity, VehicleRate } from './pay-guide'
import { vehicleLabel } from './payment-jobs'
import { vehicleKind } from './vehicle-kind'

export { addDaysToKey, dateKeyToUTC, toDateKey }

export type PayType = 'hourly' | 'weekly_overtime' | 'daily_overtime'

export const PAY_TYPES: { value: PayType; label: string; help: string }[] = [
  { value: 'hourly', label: 'Por hora', help: 'Cada trabajo se paga horas × tarifa' },
  { value: 'weekly_overtime', label: 'Por hora + overtime semanal', help: 'Después de X horas en la semana se paga con multiplicador' },
  { value: 'daily_overtime', label: 'Por hora + overtime diario', help: 'Después de X horas en el día se paga con multiplicador' },
]

export function isPayType(value: unknown): value is PayType {
  return value === 'hourly' || value === 'weekly_overtime' || value === 'daily_overtime'
}

export interface PayRule {
  id?: string
  /** YYYY-MM-DD: la regla aplica desde este día (hasta la siguiente versión) */
  effectiveFrom: string
  payType: PayType
  hourlyRate: number
  /** La hora según el vehículo del trabajo (vacío: `hourlyRate` con todos). Vale si la compañía registra el vehículo */
  vehicleRates: VehicleRate[]
  overtimeAfterHours: number | null
  overtimeMultiplier: number | null
  /** Propina que paga la compañía en cada trabajo, según el vehículo (vacío: no paga una fija) */
  gratuities: VehicleGratuity[]
  /** Horas que paga como mínimo en cada trabajo, aunque dure menos (null: solo lo trabajado) */
  minHours: number | null
}

export interface Company {
  id: string
  name: string
  color: string
  /**
   * Día en que empiezan sus semanas: 0 = domingo ... 6 = sábado. Con frecuencia
   * semanal o quincenal es el día de la semana de su fecha de inicio; con
   * mensual, la semana del overtime. Sin frecuencia, también la semana de pago.
   */
  weekStartsOn: number
  /** Frecuencia de pago por versiones (vacío = semanal, empezando en `weekStartsOn`) */
  paySchedules: PayScheduleVersion[]
  trackJobNumber: boolean
  trackVehicle: boolean
  trackServiceType: boolean
  trackCompanyPaid: boolean
  /** Ruta de cada trabajo: recogida (A), destino (B), millas, tiempo y capturas del GPS */
  trackTrip: boolean
  /** Además de las horas paga driving time y propina: cada trabajo se ve desglosado como en su reporte */
  trackPayDetail: boolean
  /** Usa el cronómetro; apagado, las horas se anotan a mano (entrada y salida) */
  timerEnabled: boolean
  archived: boolean
  sortOrder: number
  /** Correos que reciben el reporte semanal */
  reportEmails: string[]
  /** El reporte se envía solo al terminar cada semana de pago */
  autoSendReport: boolean
  /** Break sin pago que se descuenta de cada turno, en minutos (0 = no se descuenta) */
  breakMinutes: number
  /** Solo en turnos de al menos estas horas (0 = en todos) */
  breakAfterHours: number
  /** Versiones del esquema de pago, de la más antigua a la más reciente */
  payRules: PayRule[]
}

/** Fecha desde la que aplica la primera regla de una compañía (todo el historial) */
export const FIRST_RULE_DATE = '2000-01-01'

export const COMPANY_COLORS = ['#37352f', '#d9730d', '#0f7b6c', '#2e75cc', '#9065b0', '#e03e3e', '#dfab01']

export const DAY_NAMES = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado']
const DAY_SHORT = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb']

export function weekLabel(weekStartsOn: number): string {
  return `${DAY_NAMES[weekStartsOn]} a ${DAY_NAMES[(weekStartsOn + 6) % 7]}`
}

export function weekShortLabel(weekStartsOn: number): string {
  return `${DAY_SHORT[weekStartsOn]}–${DAY_SHORT[(weekStartsOn + 6) % 7]}`
}

/** Cómo le paga hoy: "Lun–Dom" (semanal), "Quincenal" o "Mensual" */
export function scheduleShortLabel(company: Company, today: string): string {
  const frequency = payFrequencyOf(company, today)
  return frequency === 'weekly' ? weekShortLabel(company.weekStartsOn) : capitalize(periodWords(frequency).adjective)
}

/** "Las semanas de pago de X van de Lunes a Domingo" / "X te paga cada quincena · periodo actual 1–14 dic" */
export function describeSchedule(company: Company, today: string): string {
  const frequency = payFrequencyOf(company, today)
  if (frequency === 'weekly') return `Las semanas de pago de ${company.name} van de ${weekLabel(company.weekStartsOn)}`
  const period = payPeriodOf(company, today)
  return `${company.name} te paga cada ${periodWords(frequency).noun} · periodo actual ${formatRange(period.start, period.end)}`
}

export function tracksJobDetails(company: Company): boolean {
  return company.trackJobNumber || company.trackVehicle || company.trackServiceType
}

/** Compañía a la que van los trabajos sin compañía asignada: la primera activa */
export function defaultCompany(companies: Company[]): Company | null {
  return companies.find(c => !c.archived) ?? companies[0] ?? null
}

export function companyOfEntry(companyId: string | null | undefined, companies: Company[]): Company | null {
  return companies.find(c => c.id === companyId) ?? defaultCompany(companies)
}

// ── Break sin pago ────────────────────────────────────────────────────────────

export const BREAK_MINUTE_OPTIONS = [15, 30, 45, 60]
export const BREAK_AFTER_OPTIONS: { hours: number; label: string }[] = [
  { hours: 0, label: 'Siempre' },
  { hours: 4, label: '4 h o más' },
  { hours: 5, label: '5 h o más' },
  { hours: 6, label: '6 h o más' },
  { hours: 8, label: '8 h o más' },
]

export interface BreakRule {
  minutes: number
  afterHours: number
}

/** Break que descuenta la compañía, o null si no descuenta */
export function breakRuleOf(company: Pick<Company, 'breakMinutes' | 'breakAfterHours'> | null | undefined): BreakRule | null {
  if (!company || company.breakMinutes <= 0) return null
  return { minutes: company.breakMinutes, afterHours: Math.max(0, company.breakAfterHours) }
}

/** "30 min sin pago en turnos de 6 h o más" */
export function describeBreak(rule: BreakRule): string {
  return `${rule.minutes} min sin pago ${rule.afterHours > 0 ? `en turnos de ${rule.afterHours} h o más` : 'en cada turno'}`
}

/**
 * Segundos de break a descontar de un turno de `shiftSeconds` (de la entrada a
 * la salida). Lo que ya se pausó el cronómetro cuenta como break: así no se
 * descuenta dos veces. Nunca deja el turno en menos de un minuto.
 */
export function breakToDeduct(rule: BreakRule | null, shiftSeconds: number, workedSeconds: number): number {
  if (!rule || shiftSeconds < rule.afterHours * 3600) return 0
  const paused = Math.max(0, shiftSeconds - workedSeconds)
  const wanted = Math.max(0, rule.minutes * 60 - paused)
  return Math.max(0, Math.min(wanted, workedSeconds - 60))
}

// ── Reglas de pago ────────────────────────────────────────────────────────────

/** Regla vigente en ese día (YYYY-MM-DD) */
export function ruleFor(company: Company, dateKey: string): PayRule {
  const rules = company.payRules
  let current = rules[0]
  for (const rule of rules) {
    if (rule.effectiveFrom <= dateKey) current = rule
  }
  return current
}

/** La hora de la regla con ese vehículo: la suya si tiene una, si no la general */
export function rateOf(rule: Pick<PayRule, 'hourlyRate' | 'vehicleRates'>, vehicle: string | null | undefined): number {
  const kind = vehicleKind(vehicle)
  if (kind === null) return rule.hourlyRate
  // `?? []`: una tarifa leída por una versión anterior no la trae
  return (rule.vehicleRates ?? []).find(item => vehicleKind(item.vehicle) === kind)?.rate ?? rule.hourlyRate
}

/** La hora de un trabajo de la compañía ese día con ese vehículo (si no registra el vehículo, la general) */
export function rateFor(company: Company, dateKey: string, vehicle: string | null | undefined): number {
  return rateOf(ruleFor(company, dateKey), company.trackVehicle ? vehicle : null)
}

/**
 * Semanas, Resumen y Calc por trabajos: para compañías por hora que registran
 * trabajos con semana de lunes a domingo (esas vistas agrupan así). Ahí lo que
 * paga la empresa se anota en cada trabajo, no con un pago por semana. Las
 * demás se ven por semana de pago (cualquier día de inicio, con overtime).
 */
export function usesJobsView(company: Company, today: string): boolean {
  return ruleFor(company, today).payType === 'hourly'
    && (company.trackJobNumber || company.trackCompanyPaid)
    && payFrequencyOf(company, today) === 'weekly'
    && company.weekStartsOn === 1
}

export interface OvertimeRules {
  /** $/hora de las horas normales */
  baseRate: number
  /** Horas a tarifa normal antes del overtime (por semana o por día) */
  thresholdHours: number
  /** Multiplicador del overtime (1.5 = hora y media) */
  multiplier: number
}

export function overtimeRulesOf(rule: PayRule): OvertimeRules | null {
  if (rule.payType === 'hourly') return null
  return {
    baseRate: rule.hourlyRate,
    thresholdHours: rule.overtimeAfterHours ?? (rule.payType === 'daily_overtime' ? 8 : 40),
    multiplier: rule.overtimeMultiplier ?? 1.5,
  }
}

function formatRate(n: number): string {
  return `$${Number.isInteger(n) ? n : n.toFixed(2)}`
}

/** La hora de la regla si es la misma con todos; null si cambia con el vehículo (`vehicles`: la compañía lo registra) */
export function singleRateOf(rule: Pick<PayRule, 'hourlyRate' | 'vehicleRates'>, vehicles: boolean): number | null {
  const differs = vehicles && (rule.vehicleRates ?? []).some(item => item.rate !== rule.hourlyRate)
  return differs ? null : rule.hourlyRate
}

/** "Sprinter $25/h · Mini Bus $30/h": las horas por vehículo que no son la general */
export function describeVehicleRates(rule: Pick<PayRule, 'hourlyRate' | 'vehicleRates'>): string {
  return (rule.vehicleRates ?? [])
    .filter(item => item.rate !== rule.hourlyRate)
    .map(item => `${vehicleLabel(item.vehicle) ?? item.vehicle} ${formatRate(item.rate)}/h`)
    .join(' · ')
}

/** "$28/h · después de 40 h/semana a 1.5x", "$30/h · Sprinter $25/h". `vehicles`: la compañía registra el vehículo */
export function describeRule(rule: PayRule, vehicles = true): string {
  const ot = overtimeRulesOf(rule)
  const unit = rule.payType === 'daily_overtime' ? 'día' : 'semana'
  const base = ot ? `${formatRate(ot.baseRate)}/h · después de ${ot.thresholdHours} h/${unit} a ${ot.multiplier}x` : `${formatRate(rule.hourlyRate)}/h`
  const byVehicle = vehicles ? describeVehicleRates(rule) : ''
  return byVehicle ? `${base} · ${byVehicle}` : base
}

/**
 * Semana de 7 días (inicio y fin inclusive) que empieza en `weekStartsOn` y
 * contiene ese día. El periodo de pago de una compañía es `payPeriodOf`.
 */
export function getPayPeriod(dateKey: string, weekStartsOn: number): DateRange {
  return weekContaining(dateKey, weekStartsOn)
}

// ── Overtime ──────────────────────────────────────────────────────────────────

export interface OvertimeInput {
  id: string
  startTime: string | Date
  duration: number | null
}

export interface EntryPay {
  regularSeconds: number
  overtimeSeconds: number
  amount: number
}

export interface OvertimeResult {
  totalSeconds: number
  regularSeconds: number
  overtimeSeconds: number
  regularPay: number
  overtimePay: number
  totalPay: number
  baseRate: number
  overtimeRate: number
  thresholdHours: number
  byEntry: Record<string, EntryPay>
}

/**
 * Reparte las horas de un periodo (semana o día) entre tarifa normal y overtime
 * en orden cronológico: las primeras `thresholdHours` horas van a tarifa base y
 * lo que pase de ahí a tarifa × multiplicador. Un trabajo que cruza el límite se
 * paga en parte normal y en parte overtime. `rateOf`: la hora de cada trabajo
 * (la de su vehículo); sin ella, la base de todos.
 */
export function computeOvertime<T extends OvertimeInput>(entries: T[], rules: OvertimeRules, rateOf: (entry: T) => number = () => rules.baseRate): OvertimeResult {
  const thresholdSeconds = rules.thresholdHours * 3600
  const overtimeRate = rules.baseRate * rules.multiplier
  const sorted = [...entries].sort(
    (a, b) => new Date(a.startTime).getTime() - new Date(b.startTime).getTime()
  )

  const byEntry: Record<string, EntryPay> = {}
  let accumulated = 0
  let regularPay = 0
  let overtimePay = 0
  for (const entry of sorted) {
    const duration = Math.max(0, entry.duration ?? 0)
    const regular = Math.min(duration, Math.max(0, thresholdSeconds - accumulated))
    const overtime = duration - regular
    const rate = rateOf(entry)
    accumulated += duration
    regularPay += (regular / 3600) * rate
    overtimePay += (overtime / 3600) * rate * rules.multiplier
    byEntry[entry.id] = {
      regularSeconds: regular,
      overtimeSeconds: overtime,
      amount: (regular / 3600) * rate + (overtime / 3600) * rate * rules.multiplier,
    }
  }

  const regularSeconds = Math.min(accumulated, thresholdSeconds)
  const overtimeSeconds = accumulated - regularSeconds

  return {
    totalSeconds: accumulated,
    regularSeconds,
    overtimeSeconds,
    regularPay,
    overtimePay,
    totalPay: regularPay + overtimePay,
    baseRate: rules.baseRate,
    overtimeRate,
    thresholdHours: rules.thresholdHours,
    byEntry,
  }
}

/** Monto de `seconds` trabajados cuando ya se llevan `priorSeconds` en el periodo. */
export function overtimeAmount(priorSeconds: number, seconds: number, rules: OvertimeRules): number {
  const thresholdSeconds = rules.thresholdHours * 3600
  const regular = Math.min(seconds, Math.max(0, thresholdSeconds - priorSeconds))
  const overtime = seconds - regular
  return (regular / 3600) * rules.baseRate + (overtime / 3600) * rules.baseRate * rules.multiplier
}

// ── Monto de cada trabajo según la regla vigente ──────────────────────────────

export interface AmountInput extends OvertimeInput {
  /** Día del trabajo (YYYY-MM-DD) */
  date: string
  /** Su vehículo: decide la hora si la compañía tiene una por vehículo */
  vehicle?: string | null
}

export interface PayScope {
  /** Clave del grupo que comparte el cálculo de overtime */
  key: string
  rule: PayRule
  kind: 'week' | 'day' | 'entry'
  /** Primer y último día del grupo */
  start: string
  end: string
}

/**
 * Grupo de cálculo de un trabajo: con overtime semanal, todos los trabajos de su
 * semana de trabajo (dentro de su periodo de pago); con overtime diario, los de
 * su día; por hora, el trabajo solo. La regla de una semana es la vigente el día
 * que empieza la semana.
 */
export function payScopeOf(company: Company, dateKey: string, entryId: string): PayScope {
  const week = workWeekOf(company, dateKey)
  const weekRule = ruleFor(company, week.start)
  if (weekRule.payType === 'weekly_overtime') {
    return { key: `w:${week.start}`, rule: weekRule, kind: 'week', start: week.start, end: week.end }
  }
  const dayRule = ruleFor(company, dateKey)
  if (dayRule.payType === 'daily_overtime') {
    return { key: `d:${dateKey}`, rule: dayRule, kind: 'day', start: dateKey, end: dateKey }
  }
  return { key: `e:${entryId}`, rule: dayRule, kind: 'entry', start: dateKey, end: dateKey }
}

/**
 * Monto de cada trabajo terminado según la regla vigente (con overtime cuando
 * corresponde). Para trabajos por hora devuelve horas × tarifa (la de su vehículo).
 */
export function computeCompanyAmounts(company: Company, entries: AmountInput[]): Record<string, EntryPay> {
  const rateOfEntry = (rule: PayRule, entry: AmountInput) => rateOf(rule, company.trackVehicle ? entry.vehicle : null)
  const groups = new Map<string, { scope: PayScope; entries: AmountInput[] }>()
  for (const entry of entries) {
    const scope = payScopeOf(company, entry.date, entry.id)
    const group = groups.get(scope.key) ?? { scope, entries: [] }
    group.entries.push(entry)
    groups.set(scope.key, group)
  }

  const result: Record<string, EntryPay> = {}
  for (const { scope, entries: list } of groups.values()) {
    const ot = overtimeRulesOf(scope.rule)
    if (ot) {
      Object.assign(result, computeOvertime(list, ot, entry => rateOfEntry(scope.rule, entry)).byEntry)
    } else {
      for (const e of list) {
        const duration = Math.max(0, e.duration ?? 0)
        result[e.id] = { regularSeconds: duration, overtimeSeconds: 0, amount: (duration / 3600) * rateOfEntry(scope.rule, e) }
      }
    }
  }
  return result
}
