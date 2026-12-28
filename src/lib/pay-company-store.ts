// Servidor de las compañías del modo "Por pago": validar sus datos, saber a
// qué compañía va cada trabajo y repartir el pago de las que pagan por día.

import { Prisma, type PayCompany as PayCompanyRow, type PrismaClient } from '@prisma/client'
import { prisma } from './prisma'
import { getFloridaDateString } from './utils'
import { parseScheduleInput, readSchedules, sameSchedules, scheduledPeriod, withSchedule } from './pay-schedule'
import { COMPANY_COLORS } from './companies'
import { invalid } from './input'
import { isPaymentMethod } from './payment-jobs'
import { COUNTED_JOBS } from './payment-store'
import { hasRate, isPayCompanyType, type PayCompany } from './pay-companies'
import { fareColumns, fareSettingsOf, parseFareSettings } from './fare-store'

type Result<T> = { ok: true; value: T } | { ok: false; error: string }
type Db = Prisma.TransactionClient | PrismaClient

const HEX_COLOR = /^#[0-9a-f]{6}$/i
const MAX_RATE = 100_000
const MAX_PARKING = 1_000

export interface CompanyStats {
  /** Ya se debe: lo de periodos terminados (o todo, sin frecuencia de pago) */
  pending: number
  pendingCount: number
  /** Días distintos con algo por cobrar */
  pendingDays: number
  /** Día más antiguo por cobrar (YYYY-MM-DD) */
  pendingSince: string | null
  /** Del periodo de pago en curso: todavía no se debe */
  upcoming: number
  upcomingCount: number
  jobCount: number
}

export function serializePayCompany(row: PayCompanyRow, stats?: CompanyStats): PayCompany {
  const payType = isPayCompanyType(row.payType) ? row.payType : 'variable'
  return {
    id: row.id,
    name: row.name,
    color: row.color,
    payType,
    rate: hasRate(payType) ? row.rate : null,
    paymentMethod: isPaymentMethod(row.paymentMethod) ? row.paymentMethod : null,
    paysLater: row.paysLater,
    paySchedules: readSchedules(row.paySchedules),
    // Total del día: sin ruta ni cronómetro por viaje (se anota el día entero)
    trackTrip: payType === 'daily_total' ? false : row.trackTrip,
    tripMeter: row.tripMeter,
    parkingAllowance: payType === 'daily_total' ? null : row.parkingAllowance,
    timerEnabled: payType === 'daily_total' ? false : row.timerEnabled,
    fare: fareSettingsOf(row),
    archived: row.archived,
    pending: Math.round((stats?.pending ?? 0) * 100) / 100,
    pendingCount: stats?.pendingCount ?? 0,
    pendingDays: stats?.pendingDays ?? 0,
    pendingSince: stats?.pendingSince ?? null,
    upcoming: Math.round((stats?.upcoming ?? 0) * 100) / 100,
    upcomingCount: stats?.upcomingCount ?? 0,
    jobCount: stats?.jobCount ?? 0,
  }
}

/**
 * Trabajos y lo que falta por cobrar de cada compañía del usuario. Con
 * frecuencia de pago, lo del periodo en curso no se debe todavía (`upcoming`).
 */
export async function companyStats(userId: string): Promise<Map<string, CompanyStats>> {
  const [all, pending, companies] = await Promise.all([
    prisma.paymentEntry.groupBy({
      by: ['companyId'],
      where: { userId, completed: true, companyId: { not: null } },
      _count: { _all: true },
    }),
    // Por día: así se sabe cuántos días faltan por cobrar y desde cuándo
    prisma.paymentEntry.groupBy({
      by: ['companyId', 'date'],
      // Solo los cerrados: uno en curso no se debe todavía
      where: { userId, ...COUNTED_JOBS, companyId: { not: null }, paymentStatus: 'pending' },
      _count: { _all: true },
      _sum: { amount: true, tip: true, tolls: true, parking: true, misc: true },
    }),
    prisma.payCompany.findMany({ where: { userId }, select: { id: true, payType: true, paySchedules: true } }),
  ])
  const versionsOf = new Map(companies.map(c => [c.id, readSchedules(c.paySchedules)]))
  // Las de total del día te pagan la propina con lo demás (no es cash del cliente)
  const tipOwed = new Set(companies.filter(c => c.payType === 'daily_total').map(c => c.id))
  const today = getFloridaDateString()
  const stats = new Map<string, CompanyStats>()
  for (const group of all) {
    if (group.companyId) {
      stats.set(group.companyId, {
        pending: 0, pendingCount: 0, pendingDays: 0, pendingSince: null, upcoming: 0, upcomingCount: 0, jobCount: group._count._all,
      })
    }
  }
  for (const group of pending) {
    const entry = group.companyId ? stats.get(group.companyId) : undefined
    if (!entry) continue
    const sum = group._sum
    // Lo que te debe: pago + lo que te devuelven (la propina cash ya la tienes;
    // la de las de total del día te la paga la compañía)
    const tip = tipOwed.has(group.companyId ?? '') ? sum.tip ?? 0 : 0
    const amount = (sum.amount ?? 0) + (sum.tolls ?? 0) + (sum.parking ?? 0) + (sum.misc ?? 0) + tip
    // Periodo que todavía no termina: aún no toca cobrarlo
    const period = scheduledPeriod(versionsOf.get(group.companyId ?? '') ?? [], group.date.toISOString().slice(0, 10))
    if (period && period.end >= today) {
      entry.upcoming += amount
      entry.upcomingCount += group._count._all
      continue
    }
    entry.pending += amount
    entry.pendingCount += group._count._all
    // Un día cuyo pago ya se cobró (solo quedan registros en $0) no cuenta
    if (amount > 0) {
      const day = group.date.toISOString().slice(0, 10)
      entry.pendingDays += 1
      if (!entry.pendingSince || day < entry.pendingSince) entry.pendingSince = day
    }
  }
  return stats
}

/**
 * Datos de una compañía (crear o editar). Con `partial` solo se validan los
 * campos que vienen; `current` es la compañía antes del cambio.
 */
export function parsePayCompanyInput(
  body: Record<string, unknown>,
  partial: boolean,
  current?: Pick<
    PayCompanyRow,
    'payType' | 'rate' | 'fareRole' | 'fareHasDriver' | 'farePlan' | 'fareRolePlans' | 'driverPlan' | 'fareCompanyPaysExtras' | 'parkingAllowance' | 'paySchedules'
  >,
): Result<Prisma.PayCompanyUncheckedUpdateInput> {
  const data: Prisma.PayCompanyUncheckedUpdateInput = {}

  if (body.name !== undefined || !partial) {
    if (typeof body.name !== 'string') return { ok: false, error: 'Escribe el nombre de la compañía' }
    const name = body.name.trim()
    if (!name) return { ok: false, error: 'Escribe el nombre de la compañía' }
    if (name.length > 60) return { ok: false, error: 'El nombre: máximo 60 caracteres' }
    data.name = name
  }
  if (body.color !== undefined) {
    if (typeof body.color !== 'string' || !HEX_COLOR.test(body.color)) return { ok: false, error: 'Color inválido' }
    data.color = body.color
  } else if (!partial) {
    data.color = COMPANY_COLORS[3]
  }

  const payType = body.payType ?? current?.payType ?? (partial ? undefined : 'per_day')
  if (body.payType !== undefined || !partial) {
    if (!isPayCompanyType(payType)) return { ok: false, error: 'Elige cómo te paga la compañía' }
    data.payType = payType
  }
  if (body.rate !== undefined || body.payType !== undefined || !partial) {
    if (!hasRate(payType as string | undefined)) {
      data.rate = null
    } else {
      const raw = body.rate === undefined ? current?.rate : body.rate
      const rate = typeof raw === 'string' ? Number(raw) : raw
      if (typeof rate !== 'number' || !Number.isFinite(rate) || rate <= 0) {
        return { ok: false, error: payType === 'per_day' ? 'Escribe cuánto te paga por día' : 'Escribe cuánto te paga por trabajo' }
      }
      if (rate > MAX_RATE) return { ok: false, error: invalid('El monto') }
      data.rate = Math.round(rate * 100) / 100
    }
  }

  if (body.paymentMethod !== undefined) {
    if (body.paymentMethod !== null && body.paymentMethod !== '' && !isPaymentMethod(body.paymentMethod)) {
      return { ok: false, error: 'Método de pago inválido' }
    }
    data.paymentMethod = body.paymentMethod || null
  }
  for (const key of ['paysLater', 'trackTrip', 'tripMeter', 'timerEnabled', 'archived'] as const) {
    if (body[key] === undefined) continue
    if (typeof body[key] !== 'boolean') return { ok: false, error: 'Datos inválidos' }
    data[key] = body[key]
  }
  // Total del día: cada día se anota entero, sin cronómetro ni ruta por viaje
  if (payType === 'daily_total') {
    data.timerEnabled = false
    data.trackTrip = false
  }

  // Parking fijo por trabajo (null o vacío: te devuelve lo que gastaste). No va
  // en las de total del día (no hay trabajos sueltos)
  if (body.parkingAllowance !== undefined) {
    if (body.parkingAllowance === null || body.parkingAllowance === '' || payType === 'daily_total') {
      data.parkingAllowance = null
    } else {
      const n = typeof body.parkingAllowance === 'string' ? Number(body.parkingAllowance) : body.parkingAllowance
      if (typeof n !== 'number' || !Number.isFinite(n) || n <= 0 || n > MAX_PARKING) return { ok: false, error: invalid('El parking por trabajo') }
      data.parkingAllowance = Math.round(n * 100) / 100
    }
  }

  // Cada cuánto paga (semanal, quincenal, mensual) o sin fecha fija (null)
  if (body.paySchedule !== undefined) {
    const parsed = parseScheduleInput(body.paySchedule, getFloridaDateString(), true)
    if (!parsed.ok) return parsed
    const saved = readSchedules(current?.paySchedules)
    if (parsed.value === null) {
      if (saved.length > 0) data.paySchedules = Prisma.DbNull
    } else {
      const versions = withSchedule(saved, undefined, parsed.value)
      if (!sameSchedules(versions, saved)) data.paySchedules = versions as unknown as Prisma.InputJsonValue
    }
  }

  // Paga un % de cada viaje: tu caso (chofer o dueño) y los porcentajes
  if (body.fare !== undefined || body.payType !== undefined || !partial) {
    if (payType === 'fare_share') {
      const saved = current ? fareSettingsOf({ ...current, payType: 'fare_share' }) : null
      const fare = parseFareSettings(body.fare, current?.payType === 'fare_share' ? saved : null)
      if (!fare.ok) return fare
      Object.assign(data, fareColumns(fare.value))
    } else if (body.fare !== undefined && body.fare !== null) {
      return { ok: false, error: 'Los porcentajes son solo para compañías que pagan un % de cada viaje' }
    }
  }
  return { ok: true, value: data }
}

// ── Compañía de cada trabajo ──────────────────────────────────────────────────

export interface JobCompanyChoice {
  companyId: string | null
  /** El pago lo pone la compañía (solo las que pagan por día) */
  amountAuto: boolean
  company: PayCompanyRow | null
}

/**
 * A qué compañía va un trabajo y si su pago es automático. Solo se aceptan
 * compañías del mismo usuario. `current` es el trabajo antes del cambio.
 */
export async function resolveJobCompany(
  userId: string,
  body: Record<string, unknown>,
  current: { companyId: string | null; amountAuto: boolean } | null,
): Promise<Result<JobCompanyChoice>> {
  let companyId = current?.companyId ?? null
  if (body.companyId !== undefined) {
    if (body.companyId === null || body.companyId === '') companyId = null
    else if (typeof body.companyId !== 'string' || body.companyId.length > 40) return { ok: false, error: 'Compañía inválida' }
    else companyId = body.companyId
  }
  const company = companyId ? await prisma.payCompany.findFirst({ where: { id: companyId, userId } }) : null
  if (companyId && !company) return { ok: false, error: 'Esa compañía ya no existe' }

  const perDay = company?.payType === 'per_day' && Boolean(company.rate)
  let amountAuto = current?.amountAuto ?? false
  if (body.autoPay !== undefined) amountAuto = body.autoPay === true
  if (body.autoPay === true && !perDay) return { ok: false, error: 'Escribe cuánto te pagaron' }
  if (!perDay) amountAuto = false
  return { ok: true, value: { companyId, amountAuto, company } }
}

function hourlyRateOf(amount: number, seconds: number | null): number {
  return seconds && seconds > 0 ? amount / (seconds / 3600) : 0
}

/**
 * Compañías que pagan por día: el pago va una sola vez por día, en el primer
 * registro automático de ese día. Si el usuario escribió a mano el pago de
 * algún registro, ese manda y los automáticos quedan en $0. Se llama después
 * de crear, editar, mover o borrar un trabajo de esa compañía.
 *
 * El día conserva el monto que ya tenía (un cambio de tarifa no altera días
 * anteriores) salvo que se pida `forceRate`.
 */
export async function rebalanceDayPay(db: Db, userId: string, companyId: string | null | undefined, date: Date, forceRate?: number): Promise<boolean> {
  if (!companyId) return false
  const company = await db.payCompany.findFirst({ where: { id: companyId, userId }, select: { payType: true, rate: true } })
  if (company?.payType !== 'per_day') return false

  const entries = await db.paymentEntry.findMany({
    where: { userId, companyId, date, completed: true },
    orderBy: [{ startTime: 'asc' }, { id: 'asc' }],
    select: { id: true, amount: true, amountAuto: true, duration: true },
  })
  const auto = entries.filter(e => e.amountAuto)
  if (auto.length === 0) return false
  const paidByHand = entries.some(e => !e.amountAuto && (e.amount ?? 0) > 0)
  const kept = Math.max(0, ...auto.map(e => e.amount ?? 0))
  const dayPay = forceRate ?? (kept > 0 ? kept : company.rate ?? 0)

  let changed = false
  for (const [i, entry] of auto.entries()) {
    const amount = !paidByHand && i === 0 ? dayPay : 0
    if (amount === (entry.amount ?? 0)) continue
    await db.paymentEntry.update({ where: { id: entry.id }, data: { amount, hourlyRate: hourlyRateOf(amount, entry.duration) } })
    changed = true
  }
  return changed
}

// ── Total del día ─────────────────────────────────────────────────────────────

/**
 * El registro que ya tiene ese día una compañía de total del día (uno por día
 * y compañía), sin contar `exceptId`. null: el día está libre o la compañía no
 * es de total del día.
 */
export async function dayTotalTaken(db: Db, userId: string, company: Pick<PayCompanyRow, 'id' | 'payType'> | null, date: Date, exceptId?: string): Promise<string | null> {
  if (company?.payType !== 'daily_total') return null
  const row = await db.paymentEntry.findFirst({
    where: { userId, companyId: company.id, date, completed: true, ...(exceptId ? { id: { not: exceptId } } : {}) },
    orderBy: { startTime: 'asc' },
    select: { id: true },
  })
  return row?.id ?? null
}

/**
 * Dentro de una transacción: espera a que nadie más esté anotando el total de
 * ese día en esa compañía (dos toques a la vez no dejan dos totales)
 */
export async function lockDayTotal(tx: Prisma.TransactionClient, companyId: string, date: Date): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`day-total:${companyId}:${date.toISOString().slice(0, 10)}`}))`
}

/** Ese día ya tiene su total en esa compañía: se cambia ese, no se agrega otro */
export function dayTotalExistsError(companyName: string): string {
  return `Ese día ya tiene su total en ${companyName}: cámbialo ahí en vez de anotar otro`
}

/** Reparte el pago de los días tocados (sin repetir el mismo día) */
export async function rebalanceDays(db: Db, userId: string, days: { companyId: string | null | undefined; date: Date | null | undefined }[]) {
  const seen = new Set<string>()
  for (const { companyId, date } of days) {
    if (!companyId || !date) continue
    const key = `${companyId}|${date.toISOString()}`
    if (seen.has(key)) continue
    seen.add(key)
    await rebalanceDayPay(db, userId, companyId, date)
  }
}

// ── Borrar una compañía con lo suyo ───────────────────────────────────────

/** Lo que se va al borrar una compañía: solo lo de ella, nada pasa a otra */
export interface CompanyDeletion {
  /** Trabajos terminados (con sus fotos y lo que toca de cada viaje) */
  jobs: number
  /** Pagos anotados con «Me pagaron» */
  payments: number
  /** Trabajos por correo que todavía no empiezan */
  upcoming: number
  /** Un trabajo en curso con ella: no se borra hasta terminarlo */
  running: boolean
}

// Sus pagos, y los de antes sin compañía que solo cubren trabajos de ella
async function paymentIdsOf(db: Db, userId: string, companyId: string): Promise<string[]> {
  const own = await db.jobPayment.findMany({ where: { userId, companyId }, select: { id: true } })
  const loose = await db.jobPayment.findMany({
    where: { userId, companyId: null, entries: { some: { companyId } } },
    select: { id: true, entries: { select: { companyId: true } } },
  })
  return [...own.map(p => p.id), ...loose.filter(p => p.entries.every(e => e.companyId === companyId)).map(p => p.id)]
}

export async function companyDeletion(db: Db, userId: string, companyId: string): Promise<CompanyDeletion> {
  const jobs = await db.paymentEntry.count({ where: { userId, companyId, completed: true } })
  const running = await db.paymentEntry.count({ where: { userId, companyId, completed: false } })
  const payments = await paymentIdsOf(db, userId, companyId)
  const upcoming = await db.upcomingJob.count({ where: { userId, payCompanyId: companyId, status: 'upcoming' } })
  return { jobs, payments: payments.length, upcoming, running: running > 0 }
}

/** Borra la compañía con sus trabajos, sus pagos y sus trabajos por correo (dentro de una transacción) */
export async function deleteCompanyWithJobs(tx: Prisma.TransactionClient, userId: string, companyId: string): Promise<void> {
  const payments = await paymentIdsOf(tx, userId, companyId)
  if (payments.length > 0) await tx.jobPayment.deleteMany({ where: { userId, id: { in: payments } } })
  // Las fotos del viaje y lo que toca de cada viaje se borran con su trabajo
  await tx.paymentEntry.deleteMany({ where: { userId, companyId } })
  await tx.upcomingJob.deleteMany({ where: { userId, payCompanyId: companyId } })
  await tx.payCompany.delete({ where: { id: companyId } })
}
