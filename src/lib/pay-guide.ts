// Las tarifas acordadas con la compañía, para calcular un trabajo sin esperar
// su reporte: la hora (PayRule.hourlyRate, o la de su vehículo en
// PayRule.vehicleRates), la propina que paga según el
// vehículo (PayRule.gratuities), las horas que garantiza en cada trabajo
// (PayRule.minHours) y el driving time, que se paga a la misma hora cuando tu
// nota dice cuántas fueron. Sin Prisma: lo comparten el servidor y la app.

import { rateFor, ruleFor, type Company } from './companies'
import { extrasPay, followsRate, guaranteeFor, round2, SAME_MONEY, type JobPayExtras, type JobPayLike } from './job-pay'
import { plain, vehicleKind } from './vehicle-kind'

/** Propina que paga la compañía en cada trabajo hecho con ese vehículo */
export interface VehicleGratuity {
  vehicle: string
  amount: number
}

export const GRATUITY_LIMITS = { vehicles: 12, name: 60, amount: 10_000 } as const

/** La hora que paga la compañía en los trabajos hechos con ese vehículo (los demás, la tarifa general) */
export interface VehicleRate {
  vehicle: string
  rate: number
}

/** Lo de un vehículo como se guarda en la tarifa: su propina fija (0: ninguna) y su hora, si tiene una propia */
export interface VehicleTerms {
  vehicle: string
  amount: number
  rate?: number
}

const MAX_RATE = 10_000

// ── El vehículo ───────────────────────────────────────────────────────────────

export { differentVehicles, vehicleFromReport, vehicleKind } from './vehicle-kind'

// ── La propina según el vehículo ──────────────────────────────────────────────

/** Las propinas guardadas en la tarifa (una por vehículo) */
export function readGratuities(json: unknown): VehicleGratuity[] {
  if (!Array.isArray(json)) return []
  const list = new Map<string, VehicleGratuity>()
  for (const raw of json.slice(0, GRATUITY_LIMITS.vehicles)) {
    const item = raw as Record<string, unknown> | null
    const vehicle = typeof item?.vehicle === 'string' ? item.vehicle.trim().slice(0, GRATUITY_LIMITS.name) : ''
    const amount = typeof item?.amount === 'number' && Number.isFinite(item.amount) ? round2(item.amount) : 0
    const kind = vehicleKind(vehicle)
    if (kind && amount > 0 && amount <= GRATUITY_LIMITS.amount && !list.has(kind)) list.set(kind, { vehicle, amount })
  }
  return [...list.values()]
}

/** Las propinas que llegan a la API. undefined: no las mandó */
export function parseGratuities(value: unknown): { ok: true; value: VehicleGratuity[] | undefined } | { ok: false; error: string } {
  if (value === undefined) return { ok: true, value: undefined }
  if (value === null) return { ok: true, value: [] }
  if (!Array.isArray(value) || value.length > GRATUITY_LIMITS.vehicles) return { ok: false, error: 'Revisa la propina de cada vehículo' }
  for (const raw of value) {
    const item = raw as Record<string, unknown> | null
    const amount = item?.amount
    if (typeof item?.vehicle !== 'string' || !item.vehicle.trim() || typeof amount !== 'number' || !Number.isFinite(amount) || amount < 0 || amount > GRATUITY_LIMITS.amount) {
      return { ok: false, error: 'Revisa la propina de cada vehículo' }
    }
  }
  return { ok: true, value: readGratuities(value) }
}

/** Lo que paga de propina con ese vehículo; null si no está acordado */
export function gratuityOf(gratuities: readonly VehicleGratuity[], vehicle: string | null | undefined): number | null {
  const kind = vehicleKind(vehicle)
  return kind === null ? null : gratuities.find(item => vehicleKind(item.vehicle) === kind)?.amount ?? null
}

// ── La hora según el vehículo ─────────────────────────────────────────────────
// Va en la misma lista que las propinas, una entrada por vehículo con su `rate`:
// así no hace falta otra columna, y una versión de la app que no la conoce sigue
// leyendo bien las propinas (se salta las de monto 0 y no mira `rate`).

/** Las horas por vehículo guardadas en la tarifa */
export function readVehicleRates(json: unknown): VehicleRate[] {
  if (!Array.isArray(json)) return []
  const list = new Map<string, VehicleRate>()
  for (const raw of json.slice(0, GRATUITY_LIMITS.vehicles)) {
    const item = raw as Record<string, unknown> | null
    const vehicle = typeof item?.vehicle === 'string' ? item.vehicle.trim().slice(0, GRATUITY_LIMITS.name) : ''
    const rate = typeof item?.rate === 'number' && Number.isFinite(item.rate) ? round2(item.rate) : 0
    const kind = vehicleKind(vehicle)
    if (kind && rate > 0 && rate <= MAX_RATE && !list.has(kind)) list.set(kind, { vehicle, rate })
  }
  return [...list.values()]
}

/** Las horas por vehículo que llegan a la API. undefined: no las mandó */
export function parseVehicleRates(value: unknown): { ok: true; value: VehicleRate[] | undefined } | { ok: false; error: string } {
  if (value === undefined) return { ok: true, value: undefined }
  if (value === null) return { ok: true, value: [] }
  if (!Array.isArray(value) || value.length > GRATUITY_LIMITS.vehicles) return { ok: false, error: 'Revisa la tarifa de cada vehículo' }
  for (const raw of value) {
    const item = raw as Record<string, unknown> | null
    const rate = item?.rate
    if (typeof item?.vehicle !== 'string' || !item.vehicle.trim() || typeof rate !== 'number' || !Number.isFinite(rate) || rate <= 0 || rate > MAX_RATE) {
      return { ok: false, error: 'Revisa la tarifa de cada vehículo' }
    }
  }
  return { ok: true, value: readVehicleRates(value) }
}

/** Lo de cada vehículo para guardarlo en la tarifa: una entrada por vehículo, con su propina y su hora */
export function vehicleTerms(gratuities: readonly VehicleGratuity[], rates: readonly VehicleRate[]): VehicleTerms[] {
  const terms = new Map<string, VehicleTerms>()
  for (const { vehicle, amount } of gratuities) {
    const kind = vehicleKind(vehicle)
    if (kind && !terms.has(kind)) terms.set(kind, { vehicle, amount })
  }
  for (const { vehicle, rate } of rates) {
    const kind = vehicleKind(vehicle)
    const term = kind ? terms.get(kind) : undefined
    if (term) term.rate ??= rate
    else if (kind) terms.set(kind, { vehicle, amount: 0, rate })
  }
  return [...terms.values()]
}

// ── El driving time en la nota ────────────────────────────────────────────────

/** "driving time", "drive time" y mal escrito ("drving", "driveing"), "tiempo de manejo" */
const DRIVE = String.raw`(?:dri?ve?(?:ing|in|ng)?\s*(?:time|tiempo)|tiempo\s+de\s+(?:manejo|dri?ve?(?:ing|in|ng)?))`
/** Sin decir "time" solo cuenta pegado a unas horas: "2 hrs drive", "2 horas de manejo" */
const DRIVE_SHORT = String.raw`(?:dri?ve?(?:ing|in|ng)?|manejo)`

const WORD_NUMBERS: Readonly<Record<string, number>> = {
  un: 1, una: 1, uno: 1, one: 1, dos: 2, two: 2, tres: 3, three: 3, cuatro: 4, four: 4, cinco: 5, five: 5, seis: 6, six: 6,
}
const NUMBER = String.raw`(?:\d{1,2}(?:[.,]\d{1,2})?(?:\s+[13]/[24])?|${Object.keys(WORD_NUMBERS).join('|')})`
const HOUR_UNIT = String.raw`(?:horas?|hours?|hrs?|hs|h)\b\.?`
const MINUTES = String.raw`\d{1,3}\s*(?:minutos?|minutes?|mins?|m)\b`
/** "2 horas", "2.5 h", "1 h 30 min", "dos horas y media", "media hora", "90 min", "1:30" */
const SPAN = String.raw`(?:${NUMBER}\s*${HOUR_UNIT}(?:\s*(?:y|con|and)?\s*(?:media|half|${MINUTES}))?|${NUMBER}\s*y\s*media\s*${HOUR_UNIT}|media\s+hora|hora\s+y\s+media|${MINUTES}|\d{1,2}:[0-5]\d(?!\s*(?:am|pm|a\.|p\.))(?:\s*${HOUR_UNIT})?)`

const MAX_NOTED_HOURS = 24

function numberOf(text: string): number {
  const [whole, fraction] = text.trim().split(/\s+/)
  const base = WORD_NUMBERS[whole] ?? Number(whole.replace(',', '.'))
  const [top, bottom] = fraction ? fraction.split('/').map(Number) : [0, 1]
  return base + top / bottom
}

/** Las horas de un texto que cumple SPAN */
function hoursOfSpan(span: string): number {
  const clock = /^(\d{1,2}):(\d{2})/.exec(span)
  if (clock) return Number(clock[1]) + Number(clock[2]) / 60
  const minutes = /(\d{1,3})\s*m(?!e)/.exec(span)
  const hours = new RegExp(`^(${NUMBER})`).exec(span)
  const isOnlyMinutes = new RegExp(`^${MINUTES}`).test(span)
  const half = /\b(?:media|half)\b/.test(span) ? 0.5 : 0
  if (span.startsWith('hora')) return 1 + half
  return (isOnlyMinutes || !hours ? 0 : numberOf(hours[1])) + half + (minutes ? Number(minutes[1]) / 60 : 0)
}

/** Horas que son de otra cosa: "espera 4 horas", "2 horas de retraso" */
const OTHER_TIME = String.raw`(?:espera(?:r|ndo)?|espere|waiting|wait|retraso|atraso|delay|trabajo|trabaje|servicio|turno|break|descanso)`

function spansIn(text: string): { start: number; end: number; text: string }[] {
  return [...text.matchAll(new RegExp(String.raw`(?<![\d.,:$/])\b${SPAN}`, 'g'))]
    .map(match => ({ start: match.index, end: match.index + match[0].length, text: match[0] }))
    .filter(span => !new RegExp(String.raw`\b${OTHER_TIME}\s*(?:de\s+|:\s*)?$`).test(text.slice(0, span.start))
      && !new RegExp(String.raw`^\s*(?:de\s+|of\s+)?${OTHER_TIME}\b`).test(text.slice(span.end)))
}

/** Las horas de driving time de una frase que lo nombra; null si no queda claro cuántas son */
function hoursInClause(clause: string, word: { start: number; end: number }): number | null {
  const spans = spansIn(clause)
  // Las horas que van pegadas mandan: "espera 4 horas y 2 horas de driving time", "5 horas con 2 de driving time"
  const beside = spans.filter(span => (span.end <= word.start && /^\s*(?:de|of|por|en|\()?\s*$/.test(clause.slice(span.end, word.start)))
    || (span.start >= word.end && /^\s*(?:[:=(-]|de|fue|fueron|son|por|for|of)*\s*$/.test(clause.slice(word.end, span.start))))
  if (beside.length === 1) return hoursOfSpan(beside[0].text)
  const loose = new RegExp(String.raw`(?<![\d.,:$/])\b(${NUMBER})\s+(?:de|of)\s+$`).exec(clause.slice(0, word.start))
  if (loose && beside.length === 0) return numberOf(loose[1])
  if (spans.length > 0) return spans.length === 1 ? hoursOfSpan(spans[0].text) : null
  // "driving time: 2", sin decir horas
  const bare = new RegExp(String.raw`^\s*(?:[:=-]|de|fue|fueron|son)?\s*(${NUMBER})(?!\s*(?:am|pm|a\.?m|p\.?m|a|-|:|/|\d|millas|miles|mi)\b)(?![\d:/$%])`).exec(clause.slice(word.end))
  return bare ? numberOf(bare[1]) : null
}

/**
 * Lo que dice tu nota del driving time: cuántas horas, o null en `hours` si lo
 * nombra sin dejar claro cuántas. null: la nota no habla de driving time.
 */
export function driveTimeInNote(note: string | null | undefined): { hours: number | null } | null {
  if (!note) return null
  const text = plain(note.replaceAll('½', ' 1/2').replaceAll('¼', ' 1/4').replaceAll('¾', ' 3/4'))
  // Frases: la coma y el punto de los números no cortan
  const clauses = text.split(/\n|;|[.,](?!\d)/)
  const strong = new RegExp(String.raw`\b${DRIVE}\b`)
  const denied = new RegExp(String.raw`\b(?:no|sin|without)\s+(?:(?:hay|hubo|lleva|tiene|paga|pagan|pagar|es)\s+)*${DRIVE}\b`)
  const short = new RegExp(String.raw`(?<![\d.,:$/])\b(${SPAN})\s*(?:de\s+|of\s+)?${DRIVE_SHORT}\b`)

  const found: (number | null)[] = []
  clauses.forEach((clause, i) => {
    const word = strong.exec(clause)
    if (word) {
      if (denied.test(clause)) return
      const here = hoursInClause(clause, { start: word.index, end: word.index + word[0].length })
      // "Driving time, 2 horas": las horas vienen en la frase de al lado
      const next = clauses[i + 1]?.trim() ?? ''
      const beside = here === null && spansIn(clause).length === 0 ? spansIn(next).find(span => span.start === 0) : undefined
      found.push(here ?? (beside ? hoursOfSpan(beside.text) : null))
      return
    }
    const brief = short.exec(clause)
    if (brief) found.push(hoursOfSpan(brief[1]))
  })
  if (found.length === 0) return null
  // Dos frases que dicen horas distintas: no se adivina
  const hours = [...new Set(found.filter((value): value is number => value !== null))]
  const [only] = hours
  return { hours: hours.length === 1 && only > 0 && only <= MAX_NOTED_HOURS ? round2(only) : null }
}

// ── Aplicarlas a un trabajo ───────────────────────────────────────────────────

/** Lo que la compañía suma a las horas */
export interface PayExtraParts {
  driveHours: number
  drivePay: number
  gratuity: number
  /** Para llegar a las horas garantizadas (null: sin calcular) */
  guaranteePay: number | null
}

export const NO_EXTRAS: PayExtraParts = { driveHours: 0, drivePay: 0, gratuity: 0, guaranteePay: 0 }

/** Las partes guardadas de un trabajo */
export function extrasOf(entry: JobPayExtras): PayExtraParts {
  return { driveHours: entry.driveHours ?? 0, drivePay: entry.drivePay ?? 0, gratuity: entry.gratuity ?? 0, guaranteePay: entry.guaranteePay ?? null }
}

/** Lo acordado con la compañía en un día concreto, para un trabajo */
export interface PayGuide {
  /** La hora: la de su vehículo, si tiene una propia */
  rate: number
  gratuities: VehicleGratuity[]
  /** Horas que paga como mínimo en cada trabajo; null: solo lo trabajado */
  minHours: number | null
}

/**
 * Lo acordado ese día para un trabajo con ese vehículo: la hora (la de su
 * vehículo, si tiene una), las propinas y la garantía. null si la compañía no
 * paga con desglose (solo las horas).
 */
export function guideOf(company: Company | null | undefined, dateKey: string, vehicle: string | null | undefined): PayGuide | null {
  if (!company?.trackPayDetail) return null
  const rule = ruleFor(company, dateKey)
  return { rate: rateFor(company, dateKey, vehicle), gratuities: company.trackVehicle ? rule.gratuities : [], minHours: rule.minHours ?? null }
}

interface GuidedJob {
  vehicle?: string | null
  /** Tu nota del trabajo */
  note?: string | null
  /** Segundos pagados */
  seconds: number | null
}

/** Lo que las tarifas suman a un trabajo con ese vehículo, esa nota y esas horas */
export function guideExtras(guide: PayGuide | null, job: GuidedJob): PayExtraParts {
  if (!guide) return NO_EXTRAS
  const driveHours = driveTimeInNote(job.note)?.hours ?? 0
  return {
    driveHours,
    drivePay: round2(driveHours * guide.rate),
    gratuity: gratuityOf(guide.gratuities, job.vehicle) ?? 0,
    guaranteePay: guaranteeFor(job.seconds, guide.rate, guide.minHours),
  }
}

const near = (a: number, b: number) => Math.abs(a - b) < SAME_MONEY

/** La garantía de horas no se escribe a mano: cambia con las horas, la tarifa o la compañía */
export function followGuarantee(current: number | null, before: PayExtraParts, after: PayExtraParts): number | null {
  return near(before.guaranteePay ?? 0, after.guaranteePay ?? 0) ? current : after.guaranteePay
}

/**
 * Cambió el vehículo, la nota, las horas o la compañía: lo que había puesto la
 * app se pone al día y lo que escribiste a mano se respeta.
 */
export function followGuide(current: PayExtraParts, before: PayExtraParts, after: PayExtraParts): PayExtraParts {
  const drive = near(current.driveHours, before.driveHours) && near(current.drivePay, before.drivePay) ? after : current
  return {
    driveHours: drive.driveHours,
    drivePay: drive.drivePay,
    gratuity: near(current.gratuity, before.gratuity) ? after.gratuity : current.gratuity,
    guaranteePay: followGuarantee(current.guaranteePay, before, after),
  }
}

/**
 * Lo que a un trabajo ya registrado le falta sumar de las tarifas. Si el monto
 * está puesto a mano no se toca: puede que ya las traiga dentro.
 */
export function missingExtras(entry: JobPayLike, guide: PayGuide | null, job: GuidedJob, overtime: boolean): PayExtraParts | null {
  if (!guide || (!overtime && !followsRate(entry, guide.rate))) return null
  const extras = guideExtras(guide, job)
  const noDrive = (entry.driveHours ?? 0) === 0 && (entry.drivePay ?? 0) === 0
  const missing = {
    driveHours: noDrive ? extras.driveHours : 0,
    drivePay: noDrive ? extras.drivePay : 0,
    gratuity: (entry.gratuity ?? 0) === 0 ? extras.gratuity : 0,
    guaranteePay: missingGuarantee(entry, guide, overtime) ?? 0,
  }
  return extrasPay(missing) > 0 ? missing : null
}

/** La garantía de horas que todavía no se le ha calculado; null si ya la tiene o el monto está puesto a mano */
export function missingGuarantee(entry: JobPayLike, guide: PayGuide | null, overtime: boolean): number | null {
  if (!guide?.minHours || (entry.guaranteePay ?? null) !== null || (!overtime && !followsRate(entry, guide.rate))) return null
  return guaranteeFor(entry.duration, guide.rate, guide.minHours)
}

/** Las partes guardadas de un trabajo más las que le faltaban */
export function addExtras(entry: JobPayLike, missing: PayExtraParts): PayExtraParts {
  return {
    driveHours: round2((entry.driveHours ?? 0) + missing.driveHours),
    drivePay: round2((entry.drivePay ?? 0) + missing.drivePay),
    gratuity: round2((entry.gratuity ?? 0) + missing.gratuity),
    guaranteePay: round2((entry.guaranteePay ?? 0) + (missing.guaranteePay ?? 0)),
  }
}

/** La propina en cash que seguramente es la que paga la compañía: del mismo monto y sin ella anotada. null: no hay duda */
export function cashTipTwin(tip: number | null | undefined, missing: Pick<PayExtraParts, 'gratuity'> | null): number | null {
  return tip && missing && missing.gratuity > 0 && near(tip, missing.gratuity) ? tip : null
}
