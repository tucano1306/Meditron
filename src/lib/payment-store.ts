// Servidor del modo "Por pago": validación de los datos de un trabajo y
// conversión de la fila de la base a lo que usa la app.

import type { JobFare, PaymentEntry, Prisma } from '@prisma/client'
import { floridaShiftToUTC } from './utils'
import { toDateKey } from './companies'
import { isPaymentMethod, JOB_EXTRAS, type CountableJob, type JobExtraKey, type PaymentJob } from './payment-jobs'
import { invalid, parseTripFields } from './input'
import { isPayCompanyType } from './pay-companies'
import { fareRefundsOf, serializeFare, type ShareColumns } from './fare-store'
import { readSchedules } from './pay-schedule'

const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/
const TIME = /^\d{2}:\d{2}$/
const MAX_SHIFT_SECONDS = 24 * 3600

type Result<T> = { ok: true; value: T } | { ok: false; error: string }

/** Trabajos que entran en las cuentas: terminados y cerrados (los en curso, hasta que se cierren, no) */
export const COUNTED_JOBS = { completed: true, closedAt: { not: null } } satisfies Prisma.PaymentEntryWhereInput

/** Un trabajo se cobra solo cerrado: mientras sigue en curso queda por cobrar */
export const COLLECT_NEEDS_CLOSE = 'Cierra el trabajo antes de cobrarlo'

/**
 * Lo que se trae de la compañía junto con cada trabajo (sus % y su parking fijo
 * solo para leer la tarifa; no salen al cliente)
 */
export const jobInclude = {
  company: { select: { name: true, color: true, payType: true, fareRole: true, farePlan: true, parkingAllowance: true, paySchedules: true } },
  fare: true,
} satisfies Prisma.PaymentEntryInclude

type JobRow = PaymentEntry & {
  company?: (ShareColumns & { name: string; color: string; paySchedules?: Prisma.JsonValue }) | null
  fare?: JobFare | null
}

/** Segundos del trabajo: los guardados o, si faltan, de la entrada a la salida */
function durationOf(row: Pick<PaymentEntry, 'startTime' | 'endTime' | 'duration'>): number {
  const end = row.endTime ?? row.startTime
  return row.duration ?? Math.max(0, Math.round((end.getTime() - row.startTime.getTime()) / 1000))
}

/** Cobrado solo si así está guardado: cualquier otra cosa es por cobrar */
const statusOf = (value: string): PaymentJob['paymentStatus'] => (value === 'paid' ? 'paid' : 'pending')

/** Solo las cifras de un trabajo: para sumar y ordenar muchos sin traerlos enteros */
export const jobSumSelect = {
  id: true,
  date: true,
  startTime: true,
  endTime: true,
  duration: true,
  amount: true,
  tip: true,
  tolls: true,
  parking: true,
  misc: true,
  paymentStatus: true,
  closedAt: true,
  fare: { select: { charges: true, paidLines: true } },
  company: { select: { payType: true, fareRole: true, farePlan: true, parkingAllowance: true } },
} satisfies Prisma.PaymentEntrySelect

/** Las cifras de un trabajo, con las mismas reglas que el trabajo entero (serializeJob) */
export interface JobSum extends CountableJob {
  id: string
  /** YYYY-MM-DD (día en Florida) */
  date: string
  startTime: string
}

export function jobSumOf(row: Prisma.PaymentEntryGetPayload<{ select: typeof jobSumSelect }>): JobSum {
  return {
    id: row.id,
    date: toDateKey(row.date),
    startTime: row.startTime.toISOString(),
    duration: durationOf(row),
    amount: row.amount ?? 0,
    tip: row.tip ?? 0,
    tolls: row.tolls,
    parking: row.parking,
    misc: row.misc,
    paymentStatus: statusOf(row.paymentStatus),
    closedAt: row.closedAt?.toISOString() ?? null,
    fare: row.fare ? { refunds: fareRefundsOf(row.fare, row.company, row.amount) } : null,
    // Solo cómo paga: en las de total del día la propina se cobra a la compañía
    company: row.company ? { payType: row.company.payType } : null,
  }
}

export function serializeJob(row: JobRow): PaymentJob {
  const start = row.startTime
  const end = row.endTime ?? row.startTime
  return {
    id: row.id,
    date: toDateKey(row.date),
    startTime: start.toISOString(),
    endTime: end.toISOString(),
    duration: durationOf(row),
    amount: row.amount ?? 0,
    tip: row.tip ?? 0,
    tolls: row.tolls,
    parking: row.parking,
    misc: row.misc,
    client: row.client,
    jobNumber: row.jobNumber,
    vehicle: row.vehicle,
    notes: row.notes,
    paymentMethod: isPaymentMethod(row.paymentMethod) ? row.paymentMethod : null,
    paymentStatus: statusOf(row.paymentStatus),
    paidAt: row.paidAt?.toISOString() ?? null,
    jobPaymentId: row.jobPaymentId,
    companyId: row.companyId,
    company: row.company
      ? {
          name: row.company.name,
          color: row.company.color,
          payType: isPayCompanyType(row.company.payType) ? row.company.payType : 'variable',
          paySchedules: readSchedules(row.company.paySchedules),
        }
      : null,
    autoPay: row.amountAuto,
    tripFrom: row.tripFrom,
    tripTo: row.tripTo,
    tripMiles: row.tripMiles,
    tripMinutes: row.tripMinutes,
    tripRoundTrip: row.tripRoundTrip,
    tripPhotoCount: row.tripPhotoCount,
    emailedAt: row.emailedAt?.toISOString() ?? null,
    emailedTo: row.emailedTo,
    closedAt: row.closedAt?.toISOString() ?? null,
    endPending: row.endPending,
    fare: row.fare ? serializeFare(row.fare, row.company, row.amount) : null,
  }
}

function money(value: unknown, field: string, required: boolean): Result<number | null> {
  if (value === undefined || value === null || value === '') {
    return required ? { ok: false, error: `${field} es obligatorio` } : { ok: true, value: null }
  }
  const n = typeof value === 'string' ? Number(value) : value
  if (typeof n !== 'number' || !Number.isFinite(n) || n < 0 || n > 100000) return { ok: false, error: invalid(field) }
  return { ok: true, value: Math.round(n * 100) / 100 }
}

function text(value: unknown, field: string, max: number): Result<string | null> {
  if (value === undefined || value === null) return { ok: true, value: null }
  if (typeof value !== 'string') return { ok: false, error: invalid(field) }
  const trimmed = value.trim()
  if (trimmed.length > max) return { ok: false, error: `${field}: máximo ${max} caracteres` }
  return { ok: true, value: trimmed || null }
}

/** Tolls, parking y misceláneos que vienen (los vacíos quedan en 0) */
export function parseJobExtras(body: Record<string, unknown>): Result<Partial<Record<JobExtraKey, number>>> {
  const extras: Partial<Record<JobExtraKey, number>> = {}
  for (const { key, label } of JOB_EXTRAS) {
    if (body[key] === undefined) continue
    const value = money(body[key], label, false)
    if (!value.ok) return value
    extras[key] = value.value ?? 0
  }
  return { ok: true, value: extras }
}

/**
 * Datos de un trabajo (crear o editar). Las horas llegan como fecha + hora de
 * entrada y salida en Florida; si la salida es antes que la entrada, el trabajo
 * cruzó la medianoche. Con `partial` solo se validan los campos que vienen.
 * Con `fareShare` (compañía de % del viaje) el pago sale de la tarifa: no se
 * pide, y los gastos del viaje no se guardan aquí sino en la tarifa.
 */
export function parseJobInput(body: Record<string, unknown>, partial: boolean, fareShare = false): Result<Prisma.PaymentEntryUncheckedUpdateInput> {
  const data: Prisma.PaymentEntryUncheckedUpdateInput = {}
  const touchesTime = body.date !== undefined || body.start !== undefined || body.end !== undefined

  let seconds: number | null = null
  if (touchesTime || !partial) {
    const { date, start, end } = body
    if (typeof date !== 'string' || !DATE_KEY.test(date)) return { ok: false, error: 'Fecha inválida' }
    if (typeof start !== 'string' || !TIME.test(start) || typeof end !== 'string' || !TIME.test(end)) {
      return { ok: false, error: 'Hora de inicio o fin inválida' }
    }
    const times = floridaShiftToUTC(date, start, end)
    if (!times) return { ok: false, error: 'Revisa la fecha y las horas' }
    seconds = Math.round((times.end.getTime() - times.start.getTime()) / 1000)
    if (seconds <= 0 || seconds > MAX_SHIFT_SECONDS) return { ok: false, error: 'El trabajo debe durar entre 1 minuto y 24 horas' }
    if (times.start.getTime() > Date.now() + 5 * 60 * 1000) return { ok: false, error: 'El trabajo no puede empezar en el futuro' }
    data.date = new Date(`${date}T00:00:00Z`)
    data.startTime = times.start
    data.endTime = times.end
    data.duration = seconds
    // La salida todavía no llega: el trabajo sigue y se termina con «Terminar trabajo»
    data.endPending = times.end.getTime() > Date.now()
  }

  // Con `autoPay` el pago lo pone la compañía (paga por día): se calcula al guardar.
  // En las de % del viaje lo pone la tarifa del trabajo.
  if (body.autoPay === true || fareShare) {
    if (!partial) data.amount = 0
  } else if (body.amount !== undefined || !partial) {
    const amount = money(body.amount, 'El pago', true)
    if (!amount.ok) return amount
    if (!amount.value) return { ok: false, error: 'El pago debe ser mayor que 0' }
    data.amount = amount.value
  }
  if (body.tip !== undefined) {
    const tip = money(body.tip, 'La propina', false)
    if (!tip.ok) return tip
    data.tip = tip.value
  }
  const extras = parseJobExtras(body)
  if (!extras.ok) return extras
  if (fareShare) {
    // Van en la tarifa: aquí se ponen en 0 (por si el trabajo venía de otra compañía)
    if (Object.keys(extras.value).length > 0) Object.assign(data, { tolls: 0, parking: 0, misc: 0 })
  } else {
    Object.assign(data, extras.value)
  }

  const texts: [keyof typeof body, 'client' | 'jobNumber' | 'vehicle' | 'notes', string, number][] = [
    ['client', 'client', 'El cliente', 80],
    ['jobNumber', 'jobNumber', 'El número de trabajo', 30],
    ['vehicle', 'vehicle', 'El vehículo', 30],
    ['notes', 'notes', 'Las notas', 500],
  ]
  for (const [key, field, label, max] of texts) {
    if (body[key] === undefined) continue
    const value = text(body[key], label, max)
    if (!value.ok) return value
    data[field] = value.value
  }

  if (body.paymentMethod !== undefined) {
    if (body.paymentMethod !== null && body.paymentMethod !== '' && !isPaymentMethod(body.paymentMethod)) {
      return { ok: false, error: 'Método de pago inválido' }
    }
    data.paymentMethod = body.paymentMethod || null
  }
  if (body.paymentStatus !== undefined || !partial) {
    // Nace por cobrar: solo queda cobrado con la foto del reporte de pago (pay-proof.ts)
    const status = body.paymentStatus ?? 'pending'
    if (status !== 'paid' && status !== 'pending') return { ok: false, error: 'Estado de cobro inválido' }
    data.paymentStatus = status
  }

  // Ruta del viaje (A → B, millas, minutos): no afecta el pago
  const trip = parseTripFields(body)
  if (!trip.ok) return trip
  Object.assign(data, trip.value)

  return { ok: true, value: data }
}

const minuteOf = (date: Date) => Math.floor(date.getTime() / 60000)

/**
 * Editar otra cosa del trabajo (notas, tarifa…) vuelve a mandar su horario. Si
 * la entrada y la salida no cambiaron, la salida sigue pendiente como estaba:
 * «Terminar trabajo» sigue a la mano aunque la hora propuesta ya haya pasado.
 */
export function keepPendingEnd(
  data: Prisma.PaymentEntryUncheckedUpdateInput,
  current: Pick<PaymentEntry, 'startTime' | 'endTime' | 'endPending'>
): Prisma.PaymentEntryUncheckedUpdateInput {
  const { startTime, endTime } = data
  const unchanged = startTime instanceof Date && endTime instanceof Date && current.endTime !== null
    && minuteOf(startTime) === minuteOf(current.startTime) && minuteOf(endTime) === minuteOf(current.endTime)
  return unchanged ? { ...data, endPending: current.endPending } : data
}

/** Margen para un reloj de teléfono un poco adelantado */
const CLOCK_SKEW_MS = 5 * 60 * 1000

/**
 * «Terminar trabajo»: la salida es la hora del teléfono (ISO), al minuto. Debe
 * ser al menos 1 minuto después de la entrada, sin pasar de 24 horas ni del
 * reloj del servidor (con un margen).
 */
export function parseFinishAt(value: unknown, start: Date, now = Date.now()): Result<{ endTime: Date; duration: number }> {
  if (typeof value !== 'string') return { ok: false, error: 'Hora de salida inválida' }
  const at = new Date(value)
  if (Number.isNaN(at.getTime())) return { ok: false, error: 'Hora de salida inválida' }
  if (at.getTime() > now + CLOCK_SKEW_MS) return { ok: false, error: 'La hora del teléfono está adelantada. Revísala e intenta otra vez.' }
  const endTime = new Date(Math.floor(at.getTime() / 60000) * 60000)
  const duration = Math.round((endTime.getTime() - start.getTime()) / 1000)
  if (duration < 60) return { ok: false, error: 'El trabajo todavía no lleva ni un minuto' }
  if (duration > MAX_SHIFT_SECONDS) return { ok: false, error: 'Pasaron más de 24 horas desde que empezó: escribe la hora en que terminó' }
  return { ok: true, value: { endTime, duration } }
}

/**
 * Completa los campos derivados al guardar: la tarifa guardada (pago entre
 * horas) y la fecha de cobro (y el pago que lo cubre) según el estado.
 */
export function withDerivedFields(
  data: Prisma.PaymentEntryUncheckedUpdateInput,
  current: Pick<PaymentEntry, 'amount' | 'duration' | 'paymentStatus' | 'paidAt'> | null
): Prisma.PaymentEntryUncheckedUpdateInput {
  const amount = (typeof data.amount === 'number' ? data.amount : current?.amount) ?? 0
  const duration = (typeof data.duration === 'number' ? data.duration : current?.duration) ?? 0
  const result = { ...data, hourlyRate: duration > 0 ? amount / (duration / 3600) : 0 }
  const status = typeof data.paymentStatus === 'string' ? data.paymentStatus : current?.paymentStatus ?? 'pending'
  // Por cobrar otra vez: sale del pago con el que se había cobrado
  if (status === 'pending') Object.assign(result, { paidAt: null, jobPaymentId: null })
  else if (!current?.paidAt || current.paymentStatus === 'pending') result.paidAt = new Date()
  return result
}
