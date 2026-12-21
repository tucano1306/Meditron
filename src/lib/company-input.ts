// Validación de los datos de compañías y reglas de pago que llegan a la API.

import { COMPANY_COLORS, isPayType, type Company, type PayRule } from './companies'
import { parseGratuities, parseVehicleRates } from './pay-guide'
import { parseScheduleInput, sameSchedules, weekStartFor, withSchedule, type PayScheduleVersion } from './pay-schedule'

const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/
const HEX_COLOR = /^#[0-9a-f]{6}$/i
const EMAIL = /^[^\s@,;<>()"]+@[^\s@,;<>()"]+\.[^\s@,;<>()"]+$/
/** Destinatarios máximos del reporte semanal */
export const MAX_REPORT_EMAILS = 5

export function isEmail(value: string): boolean {
  return value.length <= 254 && EMAIL.test(value)
}

/** "a@x.com, b@y.com" → ["a@x.com", "b@y.com"] (sin vacíos ni repetidos) */
export function splitEmails(value: string | null | undefined): string[] {
  const list = (value ?? '').split(/[,;\s]+/).map(e => e.trim().toLowerCase()).filter(Boolean)
  return [...new Set(list)]
}

/** Valida una lista de correos (arreglo o texto separado por comas) */
export function parseEmailList(value: unknown): Result<string[]> {
  const raw = Array.isArray(value) ? value.join(',') : value
  if (raw !== null && raw !== undefined && typeof raw !== 'string') return { ok: false, error: 'Correos inválidos' }
  const emails = splitEmails(raw as string | null | undefined)
  const invalid = emails.find(e => !isEmail(e))
  if (invalid) return { ok: false, error: `Correo inválido: ${invalid}` }
  if (emails.length > MAX_REPORT_EMAILS) return { ok: false, error: `Máximo ${MAX_REPORT_EMAILS} correos` }
  return { ok: true, value: emails }
}

type Result<T> = { ok: true; value: T } | { ok: false; error: string }

/** Tope de las horas garantizadas por trabajo */
const MAX_MIN_HOURS = 24

function num(value: unknown): number | null {
  const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value
  return typeof n === 'number' && Number.isFinite(n) ? n : null
}

/** La regla de pago que manda la app; sin `gratuities`, `vehicleRates` o `minHours` si no los mandó (se quedan los que había) */
type RuleInput = Omit<PayRule, 'id' | 'gratuities' | 'vehicleRates' | 'minHours'> & Partial<Pick<PayRule, 'gratuities' | 'vehicleRates' | 'minHours'>>

/** Las horas garantizadas que manda la app. undefined: no las mandó; vacío o 0: no garantiza */
function parseMinHours(value: unknown): Result<number | null | undefined> {
  if (value === undefined) return { ok: true, value: undefined }
  if (value === null || value === '' || value === 0) return { ok: true, value: null }
  const hours = num(value)
  if (hours === null || hours < 0 || hours > MAX_MIN_HOURS) return { ok: false, error: `Las horas garantizadas deben estar entre 0 y ${MAX_MIN_HOURS}` }
  return { ok: true, value: hours || null }
}

export function parseRuleInput(body: Record<string, unknown>, effectiveFrom: string): Result<RuleInput> {
  if (!DATE_KEY.test(effectiveFrom)) return { ok: false, error: 'Fecha de inicio inválida' }
  const gratuities = parseGratuities(body.gratuities)
  if (!gratuities.ok) return gratuities
  const vehicleRates = parseVehicleRates(body.vehicleRates)
  if (!vehicleRates.ok) return vehicleRates
  const minHours = parseMinHours(body.minHours)
  if (!minHours.ok) return minHours
  const sent = {
    ...(gratuities.value === undefined ? {} : { gratuities: gratuities.value }),
    ...(vehicleRates.value === undefined ? {} : { vehicleRates: vehicleRates.value }),
    ...(minHours.value === undefined ? {} : { minHours: minHours.value }),
  }
  if (!isPayType(body.payType)) return { ok: false, error: 'Tipo de pago inválido' }
  const hourlyRate = num(body.hourlyRate)
  if (hourlyRate === null || hourlyRate <= 0 || hourlyRate > 10000) {
    return { ok: false, error: 'La tarifa por hora debe ser mayor que 0' }
  }
  if (body.payType === 'hourly') {
    return { ok: true, value: { effectiveFrom, payType: 'hourly', hourlyRate, overtimeAfterHours: null, overtimeMultiplier: null, ...sent } }
  }
  const overtimeAfterHours = num(body.overtimeAfterHours)
  const maxHours = body.payType === 'daily_overtime' ? 24 : 168
  if (overtimeAfterHours === null || overtimeAfterHours <= 0 || overtimeAfterHours > maxHours) {
    return { ok: false, error: `Las horas antes del overtime deben estar entre 0 y ${maxHours}` }
  }
  const overtimeMultiplier = num(body.overtimeMultiplier)
  if (overtimeMultiplier === null || overtimeMultiplier < 1 || overtimeMultiplier > 5) {
    return { ok: false, error: 'El multiplicador del overtime debe estar entre 1 y 5' }
  }
  return { ok: true, value: { effectiveFrom, payType: body.payType, hourlyRate, overtimeAfterHours, overtimeMultiplier, ...sent } }
}

export interface CompanyFields {
  name?: string
  color?: string
  weekStartsOn?: number
  trackJobNumber?: boolean
  trackVehicle?: boolean
  trackServiceType?: boolean
  trackCompanyPaid?: boolean
  trackTrip?: boolean
  trackPayDetail?: boolean
  timerEnabled?: boolean
  archived?: boolean
  sortOrder?: number
  /** Correos del reporte semanal, separados por coma (null = ninguno) */
  reportEmails?: string | null
  autoSendReport?: boolean
  breakMinutes?: number
  breakAfterHours?: number
}

const FLAG_FIELDS = ['trackJobNumber', 'trackVehicle', 'trackServiceType', 'trackCompanyPaid', 'trackTrip', 'trackPayDetail', 'timerEnabled', 'archived', 'autoSendReport'] as const

/** Campos editables de una compañía; con `partial` solo valida los que vienen. */
export function parseCompanyInput(body: Record<string, unknown>, partial: boolean): Result<CompanyFields> {
  const value: CompanyFields = {}
  if (body.name !== undefined || !partial) {
    const name = typeof body.name === 'string' ? body.name.trim() : ''
    if (!name || name.length > 60) return { ok: false, error: 'El nombre es obligatorio (máx. 60 caracteres)' }
    value.name = name
  }
  if (body.color !== undefined) {
    if (typeof body.color !== 'string' || !HEX_COLOR.test(body.color)) return { ok: false, error: 'Color inválido' }
    value.color = body.color
  } else if (!partial) {
    value.color = COMPANY_COLORS[0]
  }
  if (body.weekStartsOn !== undefined) {
    const day = num(body.weekStartsOn)
    if (day === null || !Number.isInteger(day) || day < 0 || day > 6) return { ok: false, error: 'Día de inicio de semana inválido' }
    value.weekStartsOn = day
  }
  for (const key of FLAG_FIELDS) {
    const flag = body[key]
    if (flag !== undefined) {
      if (typeof flag !== 'boolean') return { ok: false, error: `Valor inválido para ${key}` }
      value[key] = flag
    }
  }
  if (body.reportEmails !== undefined) {
    const emails = parseEmailList(body.reportEmails)
    if (!emails.ok) return emails
    value.reportEmails = emails.value.length > 0 ? emails.value.join(', ') : null
  }
  if (body.breakMinutes !== undefined) {
    const minutes = num(body.breakMinutes)
    if (minutes === null || !Number.isInteger(minutes) || minutes < 0 || minutes > 120) {
      return { ok: false, error: 'El break debe ser de 0 a 120 minutos' }
    }
    value.breakMinutes = minutes
  }
  if (body.breakAfterHours !== undefined) {
    const hours = num(body.breakAfterHours)
    if (hours === null || hours < 0 || hours > 16) return { ok: false, error: 'Las horas mínimas para el break deben estar entre 0 y 16' }
    value.breakAfterHours = hours
  }
  if (body.sortOrder !== undefined) {
    const order = num(body.sortOrder)
    if (order === null || !Number.isInteger(order)) return { ok: false, error: 'Orden inválido' }
    value.sortOrder = order
  }
  return { ok: true, value }
}

export function isDateKey(value: unknown): value is string {
  return typeof value === 'string' && DATE_KEY.test(value)
}

export interface ScheduleChange {
  paySchedules: PayScheduleVersion[]
  /** Día de inicio de las semanas que fija la frecuencia (null con mensual: lo elige el usuario) */
  weekStartsOn: number | null
  /** Desde aquí cambian los periodos */
  from: string
}

/**
 * Frecuencia de pago que manda la app (`paySchedule: { frequency, from }`)
 * aplicada a las versiones que ya tiene la compañía. undefined = no cambia.
 */
export function parseScheduleChange(
  body: Record<string, unknown>,
  current: Pick<Company, 'paySchedules' | 'weekStartsOn'>,
  today: string,
): Result<ScheduleChange | undefined> {
  if (body.paySchedule === undefined) return { ok: true, value: undefined }
  const parsed = parseScheduleInput(body.paySchedule, today, false)
  if (!parsed.ok) return parsed
  const version = parsed.value as PayScheduleVersion
  const paySchedules = withSchedule(current.paySchedules, current.weekStartsOn, version)
  if (sameSchedules(paySchedules, current.paySchedules)) return { ok: true, value: undefined }
  return { ok: true, value: { paySchedules, weekStartsOn: weekStartFor(version), from: version.from } }
}
