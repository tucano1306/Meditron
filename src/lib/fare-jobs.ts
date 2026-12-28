// Servidor de los trabajos de las compañías que pagan un % de cada viaje:
// la compañía del usuario, buscar el trabajo de una captura o de un reporte
// de pago (por su número o por la hora) y guardar la tarifa y lo pagado.
// Todo se busca siempre con el userId de la sesión. Solo servidor.

import { Prisma, type PayCompany as PayCompanyRow } from '@prisma/client'
import { prisma } from './prisma'
import { floridaShiftToUTC } from './utils'
import { jobInclude, keepPendingEnd, parseJobInput, serializeJob, withDerivedFields } from './payment-store'
import {
  fareAmounts, fareExtras, round2, sumAmounts, withFareExtras, type FareExtraKey, type FareSettings, type PaidLine, type PayrollTarget,
} from './fare-share'
import { fareRowData, fareSettingsOf, payColumns, readFareCharges, recomputeCompanyFares, type FareJobDetails } from './fare-store'
import type { PaymentJob } from './payment-jobs'
import { linkPaid, proofsForConf, type UsableProof } from './pay-proof'

type Result<T> = { ok: true; value: T } | { ok: false; error: string; status?: number }

export interface FareCompany {
  row: PayCompanyRow
  settings: FareSettings
}

/** La compañía de % del usuario, o null si no es suya o no paga así */
export async function fareCompanyOf(userId: string, companyId: unknown): Promise<FareCompany | null> {
  if (typeof companyId !== 'string' || !companyId || companyId.length > 40) return null
  const row = await prisma.payCompany.findFirst({ where: { id: companyId, userId } })
  const settings = row ? fareSettingsOf(row) : null
  return row && settings ? { row, settings } : null
}

/** El dueño con chofer puede marcar que el viaje lo manejó su chofer */
export function canHaveDriver(settings: FareSettings): boolean {
  return settings.role === 'owner' && settings.hasDriver
}

/** Inicio del trabajo en UTC a partir del día y la hora en Florida */
function startOf(date: string, time: string): Date | null {
  return floridaShiftToUTC(date, time, time)?.start ?? null
}

const MATCH_WINDOW_MS = 2 * 3600 * 1000

export type MatchKind = 'number' | 'time'

/**
 * El trabajo que ya tienes de esta captura: el que tiene el mismo número o,
 * si no, uno sin tarifa ni número que empezó cerca de esa hora (p. ej. el que
 * hiciste con el cronómetro).
 */
export async function findFareMatch(
  userId: string,
  companyId: string,
  jobNumber: string | null,
  date: string | null,
  start: string | null,
): Promise<{ job: PaymentJob; by: MatchKind } | null> {
  if (jobNumber) {
    const row = await prisma.paymentEntry.findFirst({
      where: { userId, companyId, completed: true, jobNumber },
      include: jobInclude,
      orderBy: { createdAt: 'asc' },
    })
    if (row) return { job: serializeJob(row), by: 'number' }
  }
  const at = date && start ? startOf(date, start) : null
  if (!at) return null
  const rows = await prisma.paymentEntry.findMany({
    where: {
      userId, companyId, completed: true, fare: { is: null },
      OR: [{ jobNumber: null }, { jobNumber: '' }],
      startTime: { gte: new Date(at.getTime() - MATCH_WINDOW_MS), lte: new Date(at.getTime() + MATCH_WINDOW_MS) },
    },
    include: jobInclude,
    take: 10,
  })
  const closest = rows.sort((a, b) => Math.abs(a.startTime.getTime() - at.getTime()) - Math.abs(b.startTime.getTime() - at.getTime()))[0]
  return closest ? { job: serializeJob(closest), by: 'time' } : null
}

/** Otro trabajo de la compañía con ese número (para no repetirlo) */
export async function jobNumberTaken(userId: string, companyId: string, jobNumber: string, exceptId?: string): Promise<string | null> {
  const row = await prisma.paymentEntry.findFirst({
    where: { userId, companyId, completed: true, jobNumber, ...(exceptId ? { id: { not: exceptId } } : {}) },
    select: { id: true },
  })
  return row?.id ?? null
}

/** "13:00" + 86 min → "14:26" (puede pasar de la medianoche) */
export function addMinutesToTime(time: string, minutes: number): string {
  const [h, m] = time.split(':').map(Number)
  const total = (((h * 60 + m + minutes) % 1440) + 1440) % 1440
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`
}

const DAY_MS = 24 * 3600 * 1000

/** ¿Ya empezó? (con 5 minutos de margen, como el resto de la app) */
export function hasStarted(date: string, start: string): boolean {
  const at = startOf(date, start)
  return at !== null && at.getTime() <= Date.now() + 5 * 60 * 1000
}

/** ¿Es de hace más de un año? (seguramente la fecha se leyó mal) */
export function tooOld(date: string): boolean {
  const at = new Date(`${date}T00:00:00Z`).getTime()
  return Number.isNaN(at) || at < Date.now() - 370 * DAY_MS
}

// ── Guardar la tarifa de un trabajo ───────────────────────────────────────────

export interface FareJobInput {
  /** Trabajo que ya tienes (el que se encontró al leer la captura) */
  existingId: string | null
  /** Día y horas: obligatorios en un trabajo nuevo; en uno que ya existe solo si se cambian */
  date?: string
  start?: string
  end?: string
  jobNumber: string | null
  vehicle: string | null
  pickup: string | null
  dropoff: string | null
  /** Propina en cash tal como llega (se valida con el trabajo); undefined: no cambia */
  tip?: unknown
  details: FareJobDetails
}

const TX_OPTIONS = { maxWait: 10_000, timeout: 30_000 }

/** Crea el trabajo con su tarifa, o agrega la tarifa al que ya tienes */
export async function saveFareJob(userId: string, company: FareCompany, input: FareJobInput): Promise<Result<PaymentJob>> {
  const fare = fareRowData(input.details, company.settings)
  const title = input.details.account ?? input.details.passenger
  const touchesTime = input.date !== undefined || input.start !== undefined || input.end !== undefined

  if (input.jobNumber) {
    const taken = await jobNumberTaken(userId, company.row.id, input.jobNumber, input.existingId ?? undefined)
    if (taken) return { ok: false, error: `Ya tienes el trabajo #${input.jobNumber} con ${company.row.name}`, status: 409 }
  }

  if (input.existingId) {
    const current = await prisma.paymentEntry.findFirst({
      where: { id: input.existingId, userId, companyId: company.row.id, completed: true },
      include: { fare: true },
    })
    if (!current) return { ok: false, error: 'Ese trabajo ya no existe', status: 404 }
    if (touchesTime && input.date && input.start && !hasStarted(input.date, input.start)) {
      return { ok: false, error: 'Ese trabajo todavía no ha empezado. Guárdalo cuando lo termines.' }
    }
    const parsed = parseJobInput({
      ...(touchesTime ? { date: input.date, start: input.start, end: input.end } : {}),
      ...(input.jobNumber ? { jobNumber: input.jobNumber } : {}),
      ...(input.vehicle && !current.vehicle ? { vehicle: input.vehicle } : {}),
      ...(title && !current.client ? { client: title } : {}),
      ...(input.pickup ? { tripFrom: input.pickup } : {}),
      ...(input.dropoff ? { tripTo: input.dropoff } : {}),
      ...(input.tip === undefined ? {} : { tip: input.tip }),
    }, true)
    if (!parsed.ok) return parsed
    const seconds = typeof parsed.value.duration === 'number' ? parsed.value.duration : current.duration
    // Ya pagado según el reporte: el pago no cambia; si no, es lo que toca
    const paid = current.fare?.paidTotal ?? null
    const pay = payColumns(paid ?? fare.expectedPay, seconds)
    const row = await prisma.$transaction(async tx => {
      await tx.paymentEntry.update({ where: { id: current.id }, data: { ...keepPendingEnd(parsed.value, current), ...pay } })
      await tx.jobFare.upsert({
        where: { entryId: current.id },
        create: { ...fare, entryId: current.id, userId },
        update: fare,
      })
      return tx.paymentEntry.findUniqueOrThrow({ where: { id: current.id }, include: jobInclude })
    }, TX_OPTIONS)
    return { ok: true, value: serializeJob(row) }
  }

  if (!input.date || !input.start || !input.end) return { ok: false, error: 'Escribe el día y las horas del trabajo' }
  if (!hasStarted(input.date, input.start)) return { ok: false, error: 'Ese trabajo todavía no ha empezado. Guárdalo cuando lo termines.' }
  const parsed = parseJobInput({
    date: input.date,
    start: input.start,
    end: input.end,
    jobNumber: input.jobNumber,
    vehicle: input.vehicle,
    client: title,
    tripFrom: input.pickup,
    tripTo: input.dropoff,
    tip: input.tip,
    paymentMethod: company.row.paymentMethod,
    // Nace en curso y por cobrar: queda cobrado solo con la foto del reporte de pago
    paymentStatus: 'pending',
  }, true)
  if (!parsed.ok) return parsed
  const data = withDerivedFields({ ...parsed.value, amount: Math.max(0, fare.expectedPay) }, null)
  const row = await prisma.$transaction(async tx => {
    const created = await tx.paymentEntry.create({
      data: {
        ...(data as Prisma.PaymentEntryUncheckedCreateInput),
        companyId: company.row.id,
        amountAuto: false,
        userId,
        completed: true,
      },
    })
    await tx.jobFare.create({ data: { ...fare, entryId: created.id, userId } })
    return tx.paymentEntry.findUniqueOrThrow({ where: { id: created.id }, include: jobInclude })
  }, TX_OPTIONS)
  return { ok: true, value: serializeJob(row) }
}

// ── Gastos del viaje en la tarifa ─────────────────────────────────────────────

/**
 * Pone los tolls, parking y misceláneos de un trabajo en su tarifa (en las
 * compañías de % del viaje son líneas de la tarifa) y recalcula lo que toca.
 * Lo ya pagado según el reporte no cambia. Si no cambiaron, no hace nada.
 */
export async function setFareExtras(
  tx: Prisma.TransactionClient,
  userId: string,
  entry: { id: string; duration: number | null },
  settings: FareSettings,
  extras: Partial<Record<FareExtraKey, number>>,
): Promise<void> {
  const current = await tx.jobFare.findFirst({ where: { entryId: entry.id, userId } })
  const charges = readFareCharges(current?.charges)
  const before = fareExtras(charges)
  const wanted = { ...before, ...extras }
  if ((Object.keys(wanted) as FareExtraKey[]).every(key => round2(wanted[key]) === before[key])) return
  const next = withFareExtras(charges, wanted)

  if (!current) {
    const fare = fareRowData({ charges: next, byDriver: false, passenger: null, requirements: null, serviceType: null, account: null, billing: null, collect: null }, settings)
    await tx.jobFare.create({ data: { ...fare, entryId: entry.id, userId } })
    await tx.paymentEntry.update({ where: { id: entry.id }, data: payColumns(fare.expectedPay, entry.duration) })
    return
  }
  const amounts = fareAmounts(next, settings, current.byDriver)
  await tx.jobFare.update({
    where: { id: current.id },
    data: {
      charges: next as unknown as Prisma.InputJsonValue,
      chargesTotal: sumAmounts(next),
      ...(current.reconciledAt ? {} : { expectedPay: amounts.expectedPay }),
      ...(current.driverReconciledAt ? {} : { expectedDriverPay: amounts.expectedDriverPay }),
    },
  })
  // Ya pagado según el reporte: el pago no cambia; si no, es lo que toca
  if (current.paidTotal === null) {
    await tx.paymentEntry.update({ where: { id: entry.id }, data: payColumns(amounts.expectedPay, entry.duration) })
  }
}

/**
 * Reemplaza la tarifa y los datos del viaje de un trabajo (al editarlo) y
 * recalcula lo que toca. Lo ya pagado según el reporte no cambia.
 */
export async function setFareDetails(
  tx: Prisma.TransactionClient,
  userId: string,
  entry: { id: string; duration: number | null },
  settings: FareSettings,
  details: FareJobDetails,
): Promise<void> {
  const { expectedPay, expectedDriverPay, ...data } = fareRowData(details, settings)
  const current = await tx.jobFare.findFirst({ where: { entryId: entry.id, userId } })
  if (!current) {
    await tx.jobFare.create({ data: { ...data, expectedPay, expectedDriverPay, entryId: entry.id, userId } })
    await tx.paymentEntry.update({ where: { id: entry.id }, data: payColumns(expectedPay, entry.duration) })
    return
  }
  await tx.jobFare.update({
    where: { id: current.id },
    data: {
      ...data,
      ...(current.reconciledAt ? {} : { expectedPay }),
      ...(current.driverReconciledAt ? {} : { expectedDriverPay }),
    },
  })
  if (current.paidTotal === null) {
    await tx.paymentEntry.update({ where: { id: entry.id }, data: payColumns(expectedPay, entry.duration) })
  }
}

// ── Reporte de pago ───────────────────────────────────────────────────────────

/**
 * Trabajos que volvieron a por cobrar: se borra lo que anotaste que te pagaron
 * (del reporte o a mano) y su pago vuelve a ser lo que te toca. Lo de tu
 * chofer no cambia. Solo los del usuario.
 */
export async function clearPayrollPaid(tx: Prisma.TransactionClient, userId: string, entryIds: readonly string[]): Promise<void> {
  if (entryIds.length === 0) return
  const fares = await tx.jobFare.findMany({
    where: {
      userId,
      entryId: { in: [...entryIds] },
      entry: { userId, paymentStatus: 'pending' },
      OR: [{ reconciledAt: { not: null } }, { paidTotal: { not: null } }],
    },
    select: {
      id: true, entryId: true, charges: true, byDriver: true, expectedPay: true,
      entry: { select: { duration: true, company: true } },
    },
  })
  for (const fare of fares) {
    // Mientras estuvo pagado no se recalculaba: vuelve con los porcentajes de hoy
    const settings = fare.entry.company ? fareSettingsOf(fare.entry.company) : null
    const charges = readFareCharges(fare.charges)
    const expectedPay = settings && charges.length > 0 ? fareAmounts(charges, settings, fare.byDriver).expectedPay : fare.expectedPay
    await tx.jobFare.update({ where: { id: fare.id }, data: { paidLines: Prisma.DbNull, paidTotal: null, reconciledAt: null, expectedPay } })
    if (expectedPay !== null) {
      await tx.paymentEntry.update({ where: { id: fare.entryId }, data: payColumns(expectedPay, fare.entry.duration) })
    }
  }
}

export interface PayrollItemInput {
  conf: string
  /** El trabajo que se encontró al leer el reporte */
  jobId: string | null
  date: string | null
  time: string | null
  durationHours: number | null
  pickup: string | null
  dropoff: string | null
  lines: PaidLine[]
}

export type PayrollOutcome =
  | { conf: string; ok: true; job: PaymentJob; created: boolean }
  | { conf: string; ok: false; error: string }

/** El trabajo del reporte: el que se encontró al leerlo (si sigue siendo suyo) o el de ese número */
async function payrollEntry(tx: Prisma.TransactionClient, userId: string, companyId: string, item: PayrollItemInput) {
  const include = { fare: true } as const
  if (item.jobId) {
    const byId = await tx.paymentEntry.findFirst({ where: { id: item.jobId, userId, companyId, completed: true }, include })
    if (byId) return byId
  }
  return tx.paymentEntry.findFirst({ where: { userId, companyId, completed: true, jobNumber: item.conf }, include, orderBy: { createdAt: 'asc' } })
}

/** Un trabajo del reporte que no tenías: se crea con lo que dice el reporte */
async function createFromPayroll(tx: Prisma.TransactionClient, userId: string, company: FareCompany, item: PayrollItemInput, paid: number, now: Date) {
  if (!item.date || !item.time) return { ok: false as const, error: 'Falta el día o la hora para crear el trabajo' }
  const minutes = Math.min(1439, Math.max(1, Math.round((item.durationHours ?? 1) * 60)))
  const parsed = parseJobInput({
    date: item.date,
    start: item.time,
    end: addMinutesToTime(item.time, minutes),
    jobNumber: item.conf,
    tripFrom: item.pickup,
    tripTo: item.dropoff,
    paymentMethod: company.row.paymentMethod,
    paymentStatus: 'paid',
  }, true)
  if (!parsed.ok) return parsed
  const seconds = typeof parsed.value.duration === 'number' ? parsed.value.duration : null
  const created = await tx.paymentEntry.create({
    data: {
      ...(parsed.value as Prisma.PaymentEntryUncheckedCreateInput),
      ...payColumns(paid, seconds),
      paidAt: now,
      // Viene del reporte de pago: ya está hecho y pagado
      closedAt: now,
      companyId: company.row.id,
      amountAuto: false,
      userId,
      completed: true,
    },
  })
  return { ok: true as const, id: created.id }
}

/**
 * Guarda lo que pagó la compañía en cada trabajo del reporte. `me`: tu pago
 * (el trabajo queda cobrado con ese monto, atado a `proofs`, las fotos de las
 * hojas del reporte; si no lo tenías, se crea). `driver`: lo que la compañía
 * calculó para tu chofer (solo en trabajos que ya tienes; no cobra nada).
 */
export async function applyPayroll(
  userId: string,
  company: FareCompany,
  target: PayrollTarget,
  items: PayrollItemInput[],
  learned: FareSettings | null,
  proofs: readonly UsableProof[] | null,
): Promise<PayrollOutcome[]> {
  // Regla de seguridad: sin la foto del reporte no queda nada cobrado
  if (target === 'me' && (!proofs || proofs.length === 0)) throw new Error('Payroll paid without a proof')
  const now = new Date()
  return prisma.$transaction(async tx => {
    const outcomes: PayrollOutcome[] = []
    for (const item of items) {
      const paid = sumAmounts(item.lines)
      const lines = item.lines as unknown as Prisma.InputJsonValue
      let entry = await payrollEntry(tx, userId, company.row.id, item)
      let created = false

      if (!entry && target === 'driver') {
        outcomes.push({ conf: item.conf, ok: false, error: 'No está en tus trabajos: sube primero tu reporte o la captura del trabajo' })
        continue
      }
      if (!entry) {
        const made = await createFromPayroll(tx, userId, company, item, paid, now)
        if (!made.ok) {
          outcomes.push({ conf: item.conf, ok: false, error: made.error })
          continue
        }
        entry = await tx.paymentEntry.findUniqueOrThrow({ where: { id: made.id }, include: { fare: true } })
        created = true
      }

      const charges = entry.fare ? readFareCharges(entry.fare.charges) : []
      if (target === 'me') {
        const fareData = { paidLines: lines, paidTotal: paid, reconciledAt: now }
        await tx.jobFare.upsert({
          where: { entryId: entry.id },
          create: { charges: [], chargesTotal: 0, ...fareData, entryId: entry.id, userId },
          update: fareData,
        })
        await tx.paymentEntry.update({
          where: { id: entry.id },
          data: {
            ...payColumns(paid, entry.duration),
            paymentStatus: 'paid',
            paidAt: entry.paymentStatus === 'paid' && entry.paidAt ? entry.paidAt : now,
            // Si te lo pagaron ya está hecho: se cierra (solo se cobra cerrado)
            ...(entry.closedAt ? {} : { closedAt: now, endPending: false }),
            jobNumber: entry.jobNumber || item.conf,
          },
        })
        // Cobrado con las hojas donde sale ese número
        await linkPaid(tx, userId, [entry.id], proofsForConf(proofs ?? [], item.conf))
      } else {
        // El viaje lo manejó tu chofer: lo que le toca según sus porcentajes
        const expectedDriverPay = charges.length > 0 ? fareAmounts(charges, company.settings, true).expectedDriverPay : null
        const fareData = {
          byDriver: true,
          driverPaidLines: lines,
          driverPaidTotal: paid,
          driverReconciledAt: now,
          ...(entry.fare?.byDriver ? {} : { expectedDriverPay }),
        }
        await tx.jobFare.upsert({
          where: { entryId: entry.id },
          create: { charges: [], chargesTotal: 0, ...fareData, entryId: entry.id, userId },
          update: fareData,
        })
        if (!entry.jobNumber) await tx.paymentEntry.update({ where: { id: entry.id }, data: { jobNumber: item.conf } })
      }
      const row = await tx.paymentEntry.findUniqueOrThrow({ where: { id: entry.id }, include: jobInclude })
      outcomes.push({ conf: item.conf, ok: true, job: serializeJob(row), created })
    }

    if (learned) {
      await tx.payCompany.update({
        where: { id: company.row.id },
        data: { farePlan: learned.plan as unknown as Prisma.InputJsonValue, driverPlan: learned.driverPlan as unknown as Prisma.InputJsonValue },
      })
      await recomputeCompanyFares(tx, userId, company.row.id, learned)
    }
    return outcomes
  }, TX_OPTIONS)
}
