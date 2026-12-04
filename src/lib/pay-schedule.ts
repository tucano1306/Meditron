// Frecuencia de pago de una compañía: semanal, quincenal (cada 2 semanas) o
// mensual, contada desde el primer día de un periodo que elige el usuario.
//
// Se guarda por versiones con fecha (`from`): un cambio aplica desde su fecha y
// los periodos de antes no se mueven. Antes de la primera versión, las
// compañías por hora siguen con su semana de siempre (`weekStartsOn`) y las de
// "Por pago" no tienen periodos (lo pendiente se debe desde el primer día).
//
// Sin Prisma: lo comparten el servidor y la app.

import { addDaysToKey, daysBetweenKeys, weekContaining, weekdayOfKey, type DateRange } from './date-keys'

export type PayFrequency = 'weekly' | 'biweekly' | 'monthly'

export const PAY_FREQUENCIES: { value: PayFrequency; label: string; help: string }[] = [
  { value: 'weekly', label: 'Semanal', help: 'cada 7 días' },
  { value: 'biweekly', label: 'Quincenal', help: 'cada 2 semanas' },
  { value: 'monthly', label: 'Mensual', help: 'el mismo día cada mes' },
]

export function isPayFrequency(value: unknown): value is PayFrequency {
  return value === 'weekly' || value === 'biweekly' || value === 'monthly'
}

export interface PayScheduleVersion {
  /** Primer día del primer periodo (YYYY-MM-DD); los siguientes se cuentan desde aquí */
  from: string
  frequency: PayFrequency
}

/** Compañía con frecuencia de pago; sin `weekStartsOn` no hay periodos antes de la primera versión */
export interface ScheduleOwner {
  paySchedules: readonly PayScheduleVersion[]
  weekStartsOn?: number
}

/** Versiones máximas que se guardan (cada cambio de frecuencia agrega una) */
export const MAX_SCHEDULE_VERSIONS = 60
/** Desde aquí se guardan las semanas de siempre al poner la primera frecuencia */
const LEGACY_FROM = '2000-01-01'
const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/

// ── Palabras de cada frecuencia ───────────────────────────────────────────────

export interface PeriodWords {
  /** "semana", "quincena", "mes" */
  noun: string
  plural: string
  /** "semanal", "quincenal", "mensual" */
  adjective: string
  /** "esta semana", "esta quincena", "este mes" */
  current: string
  /** "de la semana", "de la quincena", "del mes" */
  ofThe: string
  /** "la semana", "la quincena", "el mes" */
  the: string
  /** "terminada" / "terminado" */
  ended: string
  /** "pagada" / "pagado" */
  paid: string
  /** "pagadas" / "pagados" */
  paidPlural: string
  /** "todas" / "todos" */
  all: string
}

const FEMININE = { ended: 'terminada', paid: 'pagada', paidPlural: 'pagadas', all: 'todas' }
const MASCULINE = { ended: 'terminado', paid: 'pagado', paidPlural: 'pagados', all: 'todos' }

const WORDS: Record<PayFrequency, PeriodWords> = {
  weekly: { noun: 'semana', plural: 'semanas', adjective: 'semanal', current: 'esta semana', ofThe: 'de la semana', the: 'la semana', ...FEMININE },
  biweekly: { noun: 'quincena', plural: 'quincenas', adjective: 'quincenal', current: 'esta quincena', ofThe: 'de la quincena', the: 'la quincena', ...FEMININE },
  monthly: { noun: 'mes', plural: 'meses', adjective: 'mensual', current: 'este mes', ofThe: 'del mes', the: 'el mes', ...MASCULINE },
}

export function periodWords(frequency: PayFrequency | null | undefined): PeriodWords {
  return WORDS[frequency ?? 'weekly']
}

export function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1)
}

// ── Leer y validar ────────────────────────────────────────────────────────────

function isDateKey(value: unknown): value is string {
  return typeof value === 'string' && DATE_KEY.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`))
}

function sortVersions(versions: PayScheduleVersion[]): PayScheduleVersion[] {
  // Una versión por fecha (la última gana), de la más antigua a la más reciente
  const byDate = new Map(versions.map(v => [v.from, v]))
  return [...byDate.values()].sort((a, b) => a.from.localeCompare(b.from)).slice(-MAX_SCHEDULE_VERSIONS)
}

/** Versiones guardadas en la base (JSON); lo que no sea válido se ignora */
export function readSchedules(json: unknown): PayScheduleVersion[] {
  if (!Array.isArray(json)) return []
  const valid = json.filter((v): v is PayScheduleVersion =>
    typeof v === 'object' && v !== null && isDateKey((v as PayScheduleVersion).from) && isPayFrequency((v as PayScheduleVersion).frequency))
  return sortVersions(valid.map(v => ({ from: v.from, frequency: v.frequency })))
}

type Result<T> = { ok: true; value: T } | { ok: false; error: string }

/**
 * `{ frequency, from }` que manda la app. Con `allowNone`, null quita la
 * frecuencia (compañías de "Por pago" sin fecha fija de pago).
 */
export function parseScheduleInput(value: unknown, today: string, allowNone: boolean): Result<PayScheduleVersion | null> {
  if (value === null && allowNone) return { ok: true, value: null }
  if (typeof value !== 'object' || value === null) return { ok: false, error: 'Elige cada cuánto te pagan' }
  const { frequency, from } = value as Record<string, unknown>
  if (!isPayFrequency(frequency)) return { ok: false, error: 'Elige cada cuánto te pagan' }
  if (!isDateKey(from) || from < LEGACY_FROM) return { ok: false, error: 'Elige el primer día del periodo' }
  if (from > addDaysToKey(today, 366)) return { ok: false, error: 'El periodo debe empezar dentro del próximo año' }
  return { ok: true, value: { from, frequency } }
}

// ── Periodos ──────────────────────────────────────────────────────────────────

function monthKey(year: number, month: number, day: number): string {
  // month puede salirse de 1–12: Date.UTC lo ajusta al año que toca
  const first = new Date(Date.UTC(year, month - 1, 1))
  const y = first.getUTCFullYear()
  const m = first.getUTCMonth() + 1
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate()
  return `${y}-${String(m).padStart(2, '0')}-${String(Math.min(day, lastDay)).padStart(2, '0')}`
}

/** Periodo de una versión que contiene ese día (sin recortar por la versión siguiente) */
function periodInVersion(version: PayScheduleVersion, dateKey: string): DateRange {
  if (version.frequency === 'monthly') {
    // El mismo día de cada mes; en meses más cortos, el último día del mes
    const day = Number(version.from.slice(8, 10))
    const [y, m] = dateKey.split('-').map(Number)
    let start = monthKey(y, m, day)
    let next = monthKey(y, m + 1, day)
    if (start > dateKey) {
      next = start
      start = monthKey(y, m - 1, day)
    }
    return { start, end: addDaysToKey(next, -1) }
  }
  const length = version.frequency === 'biweekly' ? 14 : 7
  const offset = Math.floor(daysBetweenKeys(version.from, dateKey) / length) * length
  const start = addDaysToKey(version.from, offset)
  return { start, end: addDaysToKey(start, length - 1) }
}

function versionIndexAt(versions: readonly PayScheduleVersion[], dateKey: string): number {
  let index = -1
  for (const [i, v] of versions.entries()) {
    if (v.from <= dateKey) index = i
  }
  return index
}

/** El periodo termina el día antes de que empiece la versión siguiente */
function clipTo(range: DateRange, next: PayScheduleVersion | undefined): DateRange {
  return next && next.from > range.start && next.from <= range.end ? { start: range.start, end: addDaysToKey(next.from, -1) } : range
}

/** Frecuencia vigente ese día; null si todavía no hay ninguna */
export function frequencyAt(versions: readonly PayScheduleVersion[], dateKey: string): PayFrequency | null {
  const index = versionIndexAt(versions, dateKey)
  return index < 0 ? null : versions[index].frequency
}

/** Periodo con frecuencia que contiene ese día; null antes de la primera versión */
export function scheduledPeriod(versions: readonly PayScheduleVersion[], dateKey: string): DateRange | null {
  const index = versionIndexAt(versions, dateKey)
  if (index < 0) return null
  return clipTo(periodInVersion(versions[index], dateKey), versions[index + 1])
}

/**
 * Periodo de pago que contiene ese día. Antes de la primera versión, la semana
 * de siempre de la compañía (o el día solo, si no tiene semana).
 */
export function payPeriodOf(owner: ScheduleOwner, dateKey: string): DateRange {
  const scheduled = scheduledPeriod(owner.paySchedules, dateKey)
  if (scheduled) return scheduled
  if (owner.weekStartsOn === undefined) return { start: dateKey, end: dateKey }
  return clipTo(weekContaining(dateKey, owner.weekStartsOn), owner.paySchedules[0])
}

/** Frecuencia del periodo que contiene ese día (sin versión: semanal) */
export function payFrequencyOf(owner: ScheduleOwner, dateKey: string): PayFrequency {
  return frequencyAt(owner.paySchedules, dateKey) ?? 'weekly'
}

/** El periodo que viene después de `period` */
export function nextPayPeriod(owner: ScheduleOwner, period: DateRange): DateRange {
  return payPeriodOf(owner, addDaysToKey(period.end, 1))
}

/** El periodo anterior a `period` */
export function previousPayPeriod(owner: ScheduleOwner, period: DateRange): DateRange {
  return payPeriodOf(owner, addDaysToKey(period.start, -1))
}

/**
 * Semana de trabajo de ese día (para el overtime semanal), siempre dentro de
 * su periodo de pago. Semanal y quincenal: bloques de 7 días desde el inicio
 * del periodo. Mensual (o sin frecuencia): la semana que empieza en `weekStartsOn`.
 */
export function workWeekOf(owner: ScheduleOwner, dateKey: string): DateRange {
  const period = payPeriodOf(owner, dateKey)
  const index = versionIndexAt(owner.paySchedules, dateKey)
  const version = index < 0 ? null : owner.paySchedules[index]
  let week: DateRange
  if (version && version.frequency !== 'monthly') week = periodInVersion({ from: version.from, frequency: 'weekly' }, dateKey)
  else if (owner.weekStartsOn !== undefined) week = weekContaining(dateKey, owner.weekStartsOn)
  else week = period
  return {
    start: week.start > period.start ? week.start : period.start,
    end: week.end < period.end ? week.end : period.end,
  }
}

// ── Cambiar la frecuencia ─────────────────────────────────────────────────────

/** Primer día desde LEGACY_FROM que cae en ese día de la semana */
function firstWeekday(weekStartsOn: number): string {
  return addDaysToKey(LEGACY_FROM, (weekStartsOn - weekdayOfKey(LEGACY_FROM) + 7) % 7)
}

/**
 * Versiones después de poner `next`: se quitan las que empezaban en su fecha
 * o después. Si no queda ninguna antes y la compañía tenía semana de pago, se
 * guarda esa semana como la primera versión para que el historial no cambie.
 */
export function withSchedule(versions: readonly PayScheduleVersion[], weekStartsOn: number | undefined, next: PayScheduleVersion): PayScheduleVersion[] {
  const kept = versions.filter(v => v.from < next.from)
  if (kept.length === 0 && weekStartsOn !== undefined) {
    const legacyFrom = firstWeekday(weekStartsOn)
    if (legacyFrom < next.from) kept.push({ from: legacyFrom, frequency: 'weekly' })
  }
  return sortVersions([...kept, next])
}

/** Las mismas versiones (para no guardar ni recalcular si nada cambió) */
export function sameSchedules(a: readonly PayScheduleVersion[], b: readonly PayScheduleVersion[]): boolean {
  return a.length === b.length && a.every((v, i) => v.from === b[i].from && v.frequency === b[i].frequency)
}

/**
 * Día de la semana que deben tener las semanas de la compañía con esa
 * frecuencia: semanal y quincenal empiezan el día de la semana de su fecha.
 * Mensual no lo fija (null).
 */
export function weekStartFor(version: PayScheduleVersion): number | null {
  return version.frequency === 'monthly' ? null : weekdayOfKey(version.from)
}
