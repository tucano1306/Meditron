// Servidor de los pagos de la compañía en Por Pago (ver job-payments): validar
// lo que llega y, en una sola operación, guardar el pago y dejar cobrados (o
// por cobrar otra vez) los trabajos que cubre.

import type { Prisma } from '@prisma/client'
import { prisma } from './prisma'
import { dateKeyToUTC, toDateKey } from './date-keys'
import { floridaWallTimeToUTC, getFloridaDateString } from './utils'
import { invalid, isDateKey, optionalMoney, optionalText, type Result } from './input'
import { isPaymentMethod } from './payment-jobs'
import { companyWhere } from './payment-search'
import { COUNTED_JOBS } from './payment-store'
import { coveredJobOf, JOB_PAYMENT_LIMITS, type JobPayment } from './job-payments'

/** Pagos que se devuelven en la lista (los más nuevos) */
const LIST_LIMIT = 100

/** Error que se le dice al usuario tal cual; deshace lo que se estaba guardando */
export class JobPaymentError extends Error {
  constructor(message: string, readonly status: 400 | 404 | 409 = 400) {
    super(message)
  }
}

const paymentInclude = {
  company: { select: { name: true, color: true, payType: true } },
  entries: {
    select: { id: true, date: true, startTime: true, client: true, jobNumber: true, amount: true, tolls: true, parking: true, misc: true },
    orderBy: { startTime: 'desc' },
  },
} satisfies Prisma.JobPaymentInclude

function serializePayment(row: Prisma.JobPaymentGetPayload<{ include: typeof paymentInclude }>): JobPayment {
  return {
    id: row.id,
    companyId: row.companyId,
    company: row.company ? { name: row.company.name, color: row.company.color, perDay: row.company.payType === 'per_day' } : null,
    paidOn: toDateKey(row.paidOn),
    amount: row.amount,
    netAmount: row.netAmount,
    method: isPaymentMethod(row.method) ? row.method : null,
    reference: row.reference,
    note: row.note,
    jobs: row.entries.map(entry => coveredJobOf({
      ...entry,
      date: toDateKey(entry.date),
      startTime: entry.startTime.toISOString(),
      amount: entry.amount ?? 0,
      tip: 0,
    })),
  }
}

interface PaymentFields {
  paidOn: Date
  amount: number
  netAmount: number | null
  method: string | null
  reference: string | null
  note: string | null
}

export interface JobPaymentInput {
  fields: Partial<PaymentFields>
  jobIds?: string[]
}

/** Datos de un pago (crear o, con `partial`, corregir solo lo que viene) */
export function parseJobPayment(body: Record<string, unknown>, partial: boolean): Result<JobPaymentInput> {
  const fields: Partial<PaymentFields> = {}

  if (body.amount !== undefined || !partial) {
    const amount = optionalMoney(body.amount, 'Lo que te pagaron')
    if (!amount.ok) return amount
    if (!amount.value) return { ok: false, error: 'Escribe cuánto te pagaron' }
    fields.amount = amount.value
  }
  if (body.paidOn !== undefined || !partial) {
    if (!isDateKey(body.paidOn) || body.paidOn < '2000-01-01') return { ok: false, error: 'Revisa la fecha del pago' }
    if (body.paidOn > getFloridaDateString()) return { ok: false, error: 'La fecha del pago no puede ser en el futuro' }
    fields.paidOn = dateKeyToUTC(body.paidOn)
  }

  const netAmount = optionalMoney(body.netAmount, 'Lo depositado')
  if (!netAmount.ok) return netAmount
  if (netAmount.value !== undefined) fields.netAmount = netAmount.value
  const reference = optionalText(body.reference, 'El número', JOB_PAYMENT_LIMITS.reference)
  if (!reference.ok) return reference
  if (reference.value !== undefined) fields.reference = reference.value
  const note = optionalText(body.note, 'La nota', JOB_PAYMENT_LIMITS.note)
  if (!note.ok) return note
  if (note.value !== undefined) fields.note = note.value
  if (body.method !== undefined) {
    if (body.method !== null && body.method !== '' && !isPaymentMethod(body.method)) return { ok: false, error: invalid('El método de pago') }
    fields.method = (body.method as string | null) || null
  }

  if (body.jobIds === undefined && partial) return { ok: true, value: { fields } }
  const ids = body.jobIds
  if (!Array.isArray(ids) || ids.length === 0 || ids.length > JOB_PAYMENT_LIMITS.jobs || !ids.every(id => typeof id === 'string')) {
    return { ok: false, error: 'Elige qué trabajos cubre el pago' }
  }
  return { ok: true, value: { fields, jobIds: [...new Set(ids as string[])] } }
}

/** Cuándo se cobró un trabajo: el día del pago (a mediodía en Florida, para que no cambie de día) */
function paidAtOf(paidOn: Date): Date {
  return floridaWallTimeToUTC(paidOn.getUTCFullYear(), paidOn.getUTCMonth() + 1, paidOn.getUTCDate(), 12, 0)
}

const TX = { maxWait: 10_000, timeout: 30_000 } as const

/**
 * Deja cobrados con este pago los trabajos elegidos. Tienen que ser de la
 * compañía y seguir por cobrar: si uno ya se cobró (doble toque, otro
 * teléfono), no se guarda nada.
 */
async function attachJobs(
  tx: Prisma.TransactionClient,
  userId: string,
  payment: { id: string; companyId: string | null; paidOn: Date; method: string | null },
  jobIds: readonly string[]
): Promise<void> {
  if (jobIds.length === 0) return
  const updated = payment.companyId === null ? { count: 0 } : await tx.paymentEntry.updateMany({
    where: { id: { in: [...jobIds] }, userId, companyId: payment.companyId, ...COUNTED_JOBS, paymentStatus: 'pending' },
    data: {
      paymentStatus: 'paid',
      paidAt: paidAtOf(payment.paidOn),
      jobPaymentId: payment.id,
      ...(payment.method ? { paymentMethod: payment.method } : {}),
    },
  })
  if (updated.count !== jobIds.length) throw new JobPaymentError('Alguno de esos trabajos ya está cobrado o cambió. Cierra, revisa Cobros e intenta otra vez.', 409)
}

/** Los trabajos de este pago vuelven a por cobrar (`keep`: los que se quedan) */
async function detachJobs(tx: Prisma.TransactionClient, userId: string, paymentId: string, keep: readonly string[]): Promise<void> {
  await tx.paymentEntry.updateMany({
    where: { userId, jobPaymentId: paymentId, id: { notIn: [...keep] } },
    data: { paymentStatus: 'pending', paidAt: null, jobPaymentId: null },
  })
}

/** Los pagos anotados, del más nuevo al más viejo; `companyIds` vacío = de todas las compañías */
export async function listJobPayments(userId: string, companyIds: readonly string[]): Promise<JobPayment[]> {
  const rows = await prisma.jobPayment.findMany({
    where: { userId, ...companyWhere(companyIds) },
    include: paymentInclude,
    orderBy: [{ paidOn: 'desc' }, { createdAt: 'desc' }],
    take: LIST_LIMIT,
  })
  return rows.map(serializePayment)
}

export async function createJobPayment(userId: string, input: JobPaymentInput): Promise<JobPayment> {
  const { fields, jobIds = [] } = input
  const { paidOn, amount } = fields
  if (!paidOn || amount === undefined) throw new JobPaymentError('Datos inválidos')

  const row = await prisma.$transaction(async tx => {
    const jobs = await tx.paymentEntry.findMany({
      where: { id: { in: jobIds }, userId },
      select: { companyId: true, company: { select: { payType: true } } },
    })
    const companyId = jobs[0]?.companyId ?? null
    if (jobs.length !== jobIds.length || companyId === null || jobs.some(job => job.companyId !== companyId)) {
      throw new JobPaymentError('Elige trabajos de una sola compañía')
    }
    // Las de % del viaje se cobran con su reporte de pago, viaje por viaje
    if (jobs[0].company?.payType === 'fare_share') throw new JobPaymentError('Esta compañía se cobra con su reporte de pago')

    const payment = await tx.jobPayment.create({ data: { ...fields, paidOn, amount, userId, companyId } })
    await attachJobs(tx, userId, payment, jobIds)
    return tx.jobPayment.findUniqueOrThrow({ where: { id: payment.id }, include: paymentInclude })
  }, TX)
  return serializePayment(row)
}

/** Corrige un pago; con `jobIds`, también qué trabajos cubre (los que salen vuelven a por cobrar) */
export async function updateJobPayment(userId: string, id: string, input: JobPaymentInput): Promise<JobPayment> {
  const row = await prisma.$transaction(async tx => {
    const current = await tx.jobPayment.findFirst({ where: { id, userId }, select: { id: true, entries: { select: { id: true } } } })
    if (!current) throw new JobPaymentError('Pago no encontrado', 404)
    const payment = await tx.jobPayment.update({ where: { id }, data: input.fields })

    if (input.jobIds) await detachJobs(tx, userId, id, input.jobIds)
    // Los que ya cubría siguen la fecha y el método corregidos
    if (input.fields.paidOn || input.fields.method) {
      await tx.paymentEntry.updateMany({
        where: { userId, jobPaymentId: id },
        data: { paidAt: paidAtOf(payment.paidOn), ...(payment.method ? { paymentMethod: payment.method } : {}) },
      })
    }
    if (input.jobIds) {
      const covered = new Set(current.entries.map(entry => entry.id))
      await attachJobs(tx, userId, payment, input.jobIds.filter(jobId => !covered.has(jobId)))
    }
    return tx.jobPayment.findUniqueOrThrow({ where: { id }, include: paymentInclude })
  }, TX)
  return serializePayment(row)
}

/** Quita un pago: sus trabajos vuelven a por cobrar */
export async function deleteJobPayment(userId: string, id: string): Promise<void> {
  await prisma.$transaction(async tx => {
    await detachJobs(tx, userId, id, [])
    const deleted = await tx.jobPayment.deleteMany({ where: { id, userId } })
    if (deleted.count === 0) throw new JobPaymentError('Pago no encontrado', 404)
  }, TX)
}
