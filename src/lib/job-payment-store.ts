// Servidor de los pagos de la compañía en Por Pago (ver job-payments): validar
// lo que llega y, en una sola operación, guardar el pago y dejar cobrados (o
// por cobrar otra vez) los trabajos que cubre. Regla de seguridad: un pago sin
// la foto del reporte de pago (o del depósito) no deja nada cobrado; cada
// trabajo cobrado queda atado a esas fotos (pay-proof.ts).

import type { Prisma } from '@prisma/client'
import { prisma } from './prisma'
import { dateKeyToUTC, toDateKey } from './date-keys'
import { floridaWallTimeToUTC, getFloridaDateString } from './utils'
import { invalid, isDateKey, optionalMoney, optionalText, type Result } from './input'
import { isPaymentMethod } from './payment-jobs'
import { countsDays } from './pay-companies'
import { companyWhere } from './payment-search'
import { COUNTED_JOBS } from './payment-store'
import { coveredJobOf, JOB_PAYMENT_LIMITS, type JobPayment } from './job-payments'
import {
  linkPaid, MAX_PROOFS_PER_PAYMENT, PAID_NEEDS_PROOF, parseProofIds, PROOF_GONE, PROOF_NEEDS_UPDATE, unlinkPaid, usableProofs,
} from './pay-proof'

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
  proofs: { select: { id: true, createdAt: true }, orderBy: { createdAt: 'asc' } },
} satisfies Prisma.JobPaymentInclude

function serializePayment(row: Prisma.JobPaymentGetPayload<{ include: typeof paymentInclude }>): JobPayment {
  return {
    id: row.id,
    companyId: row.companyId,
    company: row.company ? { name: row.company.name, color: row.company.color, perDay: countsDays(row.company.payType) } : null,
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
    proofs: row.proofs.map(proof => ({ id: proof.id, at: proof.createdAt.toISOString() })),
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
  /** Fotos del reporte o del depósito (ya subidas a /api/pay-proofs) que se le ponen */
  proofIds: string[]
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

  // Sin la foto no se anota: una versión de antes de la app no la manda
  const proofIds = parseProofIds(body.proofIds, MAX_PROOFS_PER_PAYMENT)
  if (proofIds === null) return { ok: false, error: 'Revisa las fotos del pago' }
  if (!partial && body.proofIds === undefined) return { ok: false, error: PROOF_NEEDS_UPDATE }
  if (!partial && proofIds.length === 0) return { ok: false, error: 'Pon la foto del reporte de pago o del depósito' }

  if (body.jobIds === undefined && partial) return { ok: true, value: { fields, proofIds } }
  const ids = body.jobIds
  if (!Array.isArray(ids) || ids.length === 0 || ids.length > JOB_PAYMENT_LIMITS.jobs || !ids.every(id => typeof id === 'string')) {
    return { ok: false, error: 'Elige qué trabajos cubre el pago' }
  }
  return { ok: true, value: { fields, jobIds: [...new Set(ids as string[])], proofIds } }
}

/** Cuándo se cobró un trabajo: el día del pago (a mediodía en Florida, para que no cambie de día) */
function paidAtOf(paidOn: Date): Date {
  return floridaWallTimeToUTC(paidOn.getUTCFullYear(), paidOn.getUTCMonth() + 1, paidOn.getUTCDate(), 12, 0)
}

const TX = { maxWait: 10_000, timeout: 30_000 } as const

/**
 * Deja cobrados con este pago los trabajos elegidos, atados a sus fotos. Tienen
 * que ser de la compañía y seguir por cobrar: si uno ya se cobró (doble toque,
 * otro teléfono), no se guarda nada. Un pago sin foto no cobra nada.
 */
async function attachJobs(
  tx: Prisma.TransactionClient,
  userId: string,
  payment: { id: string; companyId: string | null; paidOn: Date; method: string | null },
  jobIds: readonly string[]
): Promise<void> {
  if (jobIds.length === 0) return
  const proofs = await tx.payProof.findMany({ where: { userId, jobPaymentId: payment.id }, select: { id: true } })
  if (proofs.length === 0) throw new JobPaymentError(PAID_NEEDS_PROOF)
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
  await linkPaid(tx, userId, jobIds, proofs.map(proof => proof.id))
}

/** Le pone al pago las fotos recién subidas (de la cuenta, de su compañía y de ningún otro pago) */
async function attachProofs(tx: Prisma.TransactionClient, userId: string, payment: { id: string; companyId: string | null }, proofIds: readonly string[]): Promise<void> {
  if (proofIds.length === 0) return
  const proofs = payment.companyId === null ? null : await usableProofs(tx, userId, proofIds, 'payment', new Set([payment.companyId]))
  if (!proofs || proofs.some(proof => proof.jobPaymentId !== null && proof.jobPaymentId !== payment.id)) throw new JobPaymentError(PROOF_GONE)
  await tx.payProof.updateMany({ where: { id: { in: [...proofIds] }, userId, jobPaymentId: null }, data: { jobPaymentId: payment.id } })
  if (await tx.payProof.count({ where: { userId, jobPaymentId: payment.id } }) > MAX_PROOFS_PER_PAYMENT) {
    throw new JobPaymentError(`Un pago lleva hasta ${MAX_PROOFS_PER_PAYMENT} fotos`)
  }
  // Los trabajos que ya cubría quedan también con las fotos nuevas
  const covered = await tx.paymentEntry.findMany({ where: { userId, jobPaymentId: payment.id }, select: { id: true } })
  await linkPaid(tx, userId, covered.map(entry => entry.id), proofIds)
}

/** Los trabajos de este pago vuelven a por cobrar (`keep`: los que se quedan), sin la foto del cobro */
async function detachJobs(tx: Prisma.TransactionClient, userId: string, paymentId: string, keep: readonly string[]): Promise<void> {
  const leaving = await tx.paymentEntry.findMany({ where: { userId, jobPaymentId: paymentId, id: { notIn: [...keep] } }, select: { id: true } })
  if (leaving.length === 0) return
  const ids = leaving.map(entry => entry.id)
  await tx.paymentEntry.updateMany({
    where: { userId, id: { in: ids } },
    data: { paymentStatus: 'pending', paidAt: null, jobPaymentId: null },
  })
  await unlinkPaid(tx, userId, ids)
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
  const { fields, jobIds = [], proofIds } = input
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

    if (proofIds.length === 0) throw new JobPaymentError('Pon la foto del reporte de pago o del depósito')

    const payment = await tx.jobPayment.create({ data: { ...fields, paidOn, amount, userId, companyId } })
    await attachProofs(tx, userId, payment, proofIds)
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
    await attachProofs(tx, userId, payment, input.proofIds)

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
