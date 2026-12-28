// Una sola vez, al empezar la regla de la foto: nada de lo que estaba cobrado
// tiene la foto del reporte de pago que lo respalde, así que todo vuelve a por
// cobrar. Por Pago: los trabajos cobrados (y lo que se anotó que pagaron del
// reporte) y los pagos anotados. Por Hora: los trabajos marcados «Cobrado» y las
// semanas marcadas pagadas. Antes de cambiar nada se copia cómo estaba cada
// cosa en PaidReset, con su cuenta, para poder devolverlo. Corre dentro de la
// transacción de pay-proof-schema.ts. Solo servidor.

import { Prisma } from '@prisma/client'
import { clearPayrollPaid } from './fare-jobs'

/** La marca (fila `done` de PaidReset) de que ya se hizo */
export const RESET_ID = 'photo-rule-2026-12'

export interface ResetCounts {
  /** Trabajos de Por Pago que estaban cobrados */
  jobs: number
  /** De esos, los que tenían lo que pagaron según el reporte */
  fares: number
  /** Pagos anotados (Por Pago) */
  payments: number
  /** Trabajos de Por Hora marcados «Cobrado» */
  hourly: number
  /** Semanas de Por Hora marcadas pagadas */
  weeks: number
}

type Backup = Prisma.PaidResetCreateManyInput

/** Las fechas como texto: así se guardan en el JSON de la copia */
const json = (value: unknown) => JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue

/** De a pocos: una base con muchos datos no hace una sola sentencia gigante */
const CHUNK = 500

function chunks<T>(list: readonly T[]): T[][] {
  const out: T[][] = []
  for (let i = 0; i < list.length; i += CHUNK) out.push(list.slice(i, i + CHUNK))
  return out
}

export async function resetPaidOnce(tx: Prisma.TransactionClient): Promise<ResetCounts> {
  const jobs = await tx.paymentEntry.findMany({
    where: { paymentStatus: 'paid' },
    select: { id: true, userId: true, paymentStatus: true, paidAt: true, jobPaymentId: true, paymentMethod: true, amount: true, hourlyRate: true },
  })
  const jobIds = jobs.map(job => job.id)
  const fares = jobIds.length === 0 ? [] : await tx.jobFare.findMany({
    where: { entryId: { in: jobIds }, OR: [{ reconciledAt: { not: null } }, { paidTotal: { not: null } }] },
    select: { id: true, entryId: true, userId: true, paidLines: true, paidTotal: true, reconciledAt: true, expectedPay: true },
  })
  const payments = await tx.jobPayment.findMany({ include: { entries: { select: { id: true } } } })
  const hourly = await tx.timeEntry.findMany({ where: { collectedAt: { not: null } }, select: { id: true, userId: true, collectedAt: true } })
  const weeks = await tx.weekPayment.findMany({ include: { company: { select: { userId: true } } } })

  // La copia de cómo estaba, antes de cambiar nada
  const backup: Backup[] = [
    ...jobs.map(({ id, userId, ...before }): Backup => ({ kind: 'payment_entry', rowId: id, userId, before: json(before) })),
    ...fares.map(({ id, userId, ...before }): Backup => ({ kind: 'job_fare', rowId: id, userId, before: json(before) })),
    ...payments.map(({ id, userId, entries, ...before }): Backup => ({ kind: 'job_payment', rowId: id, userId, before: json({ ...before, jobIds: entries.map(entry => entry.id) }) })),
    ...hourly.map(({ id, userId, ...before }): Backup => ({ kind: 'time_entry', rowId: id, userId, before: json(before) })),
    ...weeks.map(({ id, company, ...before }): Backup => ({ kind: 'week_payment', rowId: id, userId: company.userId, before: json(before) })),
  ]
  for (const part of chunks(backup)) await tx.paidReset.createMany({ data: part })

  // Por Pago: por cobrar, sin el pago que lo cubría; lo del reporte se borra y su pago vuelve a lo que le toca
  for (const part of chunks(jobIds)) {
    await tx.paymentEntry.updateMany({ where: { id: { in: part } }, data: { paymentStatus: 'pending', paidAt: null, jobPaymentId: null } })
  }
  const byUser = new Map<string, string[]>()
  for (const job of jobs) byUser.set(job.userId, [...(byUser.get(job.userId) ?? []), job.id])
  for (const [userId, ids] of byUser) {
    for (const part of chunks(ids)) await clearPayrollPaid(tx, userId, part)
  }
  for (const part of chunks(payments.map(payment => payment.id))) await tx.jobPayment.deleteMany({ where: { id: { in: part } } })

  // Por Hora: los revisados siguen revisados (lo que dice el reporte), pero no cobrados
  for (const part of chunks(hourly.map(entry => entry.id))) {
    await tx.timeEntry.updateMany({ where: { id: { in: part } }, data: { collectedAt: null } })
  }
  for (const part of chunks(weeks.map(week => week.id))) await tx.weekPayment.deleteMany({ where: { id: { in: part } } })

  // Un trabajo nuevo nace por cobrar aunque alguna parte de la app no lo diga
  await tx.$executeRawUnsafe(`ALTER TABLE "PaymentEntry" ALTER COLUMN "paymentStatus" SET DEFAULT 'pending'`)

  const counts: ResetCounts = { jobs: jobs.length, fares: fares.length, payments: payments.length, hourly: hourly.length, weeks: weeks.length }
  await tx.paidReset.create({ data: { kind: 'done', rowId: RESET_ID, before: json(counts) } })
  return counts
}
