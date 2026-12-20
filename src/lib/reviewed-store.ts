// Los trabajos Por Hora cotejados con el reporte de pago: cuánto llevas para
// cobrar, qué no cumple lo acordado y cuáles ya cobraste. Todo se busca siempre
// con el userId de la sesión. Solo servidor.

import type { Prisma } from '@prisma/client'
import { prisma } from './prisma'
import { ruleFor, type Company } from './companies'
import { correctionNote } from './correction-note'
import { toDateKey } from './date-keys'
import { TEXT_LIMITS } from './input'
import { paidByPart, readPaidParts, SAME_MONEY, sumParts } from './job-pay'
import { payFaults, type DriveElsewhere, type PayFault } from './pay-faults'
import { driveTimeInNote, guideOf } from './pay-guide'
import { unfilledSummary } from './pay-guide-store'
import { payPeriodOf } from './pay-schedule'
import { sumPaid, type ReviewedJob, type ReviewedPay, type ReviewRequest } from './reviewed-pay'

/** Por cobrar caben todos los de meses; de los cobrados se muestran los últimos */
const MAX_OPEN = 500
const MAX_COLLECTED = 60
export const MAX_COLLECT = MAX_OPEN
/** Tiempo para deshacer lo marcado cuando ya no queda nada por cobrar */
const JUST_COLLECTED_MS = 14 * 24 * 60 * 60 * 1000

const reviewedSelect = {
  id: true, date: true, startTime: true, duration: true, jobNumber: true, vehicle: true, observation: true, companyPaid: true, paidLines: true, driveHours: true,
  correctionPending: true, correctionResolved: true, emailedAt: true, collectedAt: true,
} satisfies Prisma.TimeEntrySelect

type ReviewedRow = Prisma.TimeEntryGetPayload<{ select: typeof reviewedSelect }>

const reviewedWhere = (userId: string, companyId: string) =>
  ({ userId, companyId, endTime: { not: null }, reconciledAt: { not: null }, companyPaid: { gt: 0 } }) satisfies Prisma.TimeEntryWhereInput

const drivePaid = (row: ReviewedRow) => paidByPart(readPaidParts(row.paidLines) ?? []).drive?.amount ?? 0

/** Otro trabajo de ese día con un driving time que su nota no pide: puede ser el de este */
function driveElsewhereOf(row: ReviewedRow, rows: readonly ReviewedRow[]): DriveElsewhere | null {
  const date = toDateKey(row.date)
  const other = rows.find(candidate => candidate.id !== row.id && toDateKey(candidate.date) === date && drivePaid(candidate) > 0 && !driveTimeInNote(candidate.observation)?.hours)
  return other ? { conf: other.jobNumber ?? 'otro trabajo', amount: drivePaid(other) } : null
}

function faultsOf(row: ReviewedRow, rows: readonly ReviewedRow[], company: Company): PayFault[] {
  // Ya lo corrigieron: lo que dice la hoja vieja no cuenta
  if (row.correctionResolved) return []
  // Las líneas guardadas no suman lo que pagaron: no se sabe qué falta de verdad
  const parts = readPaidParts(row.paidLines) ?? []
  if (Math.abs(sumParts(parts) - (row.companyPaid ?? 0)) >= SAME_MONEY) return []
  const date = toDateKey(row.date)
  const guide = guideOf(company, date)
  return payFaults({
    rate: ruleFor(company, date).hourlyRate,
    gratuities: guide?.gratuities ?? [],
    minHours: guide?.minHours ?? null,
    vehicle: row.vehicle,
    note: guide ? row.observation : null,
    driveHours: row.driveHours,
    seconds: row.duration,
    parts,
    driveElsewhere: driveElsewhereOf(row, rows),
  })
}

export async function reviewedPayOf(userId: string, company: Company): Promise<ReviewedPay> {
  const where = reviewedWhere(userId, company.id)
  const [open, collected, unfilled] = await Promise.all([
    prisma.timeEntry.findMany({ where: { ...where, collectedAt: null }, select: reviewedSelect, orderBy: { startTime: 'desc' }, take: MAX_OPEN }),
    prisma.timeEntry.findMany({ where: { ...where, collectedAt: { not: null } }, select: reviewedSelect, orderBy: { startTime: 'desc' }, take: MAX_COLLECTED }),
    unfilledSummary(userId, company),
  ])
  const rows = [...open, ...collected]
  const serialize = (row: ReviewedRow): ReviewedJob => {
    const date = toDateKey(row.date)
    const { start, end } = payPeriodOf(company, date)
    return {
      id: row.id,
      date,
      startTime: row.startTime.toISOString(),
      jobNumber: row.jobNumber,
      vehicle: row.vehicle,
      paid: row.companyPaid ?? 0,
      faults: faultsOf(row, rows, company),
      asked: row.correctionPending && !row.correctionResolved,
      emailedAt: row.emailedAt?.toISOString() ?? null,
      period: { start, end },
    }
  }
  const jobs = open.map(serialize)
  const since = Date.now() - JUST_COLLECTED_MS
  const justCollected = collected.some(row => row.collectedAt !== null && row.collectedAt.getTime() >= since)
  return { total: sumPaid(jobs), jobs, collected: collected.map(serialize), justCollected, unfilled }
}

/** Marca (o desmarca) como cobrados trabajos ya revisados. Devuelve cuántos cambió */
export async function setCollected(userId: string, companyId: string, jobIds: readonly string[], collected: boolean): Promise<number> {
  const { count } = await prisma.timeEntry.updateMany({
    where: { ...reviewedWhere(userId, companyId), id: { in: [...jobIds] }, collectedAt: collected ? null : { not: null } },
    data: { collectedAt: collected ? new Date() : null },
  })
  return count
}

/**
 * Las fallas que se piden revisar, calculadas otra vez con lo guardado: al
 * correo no llega nada que no salga de los trabajos. null si alguna ya no está.
 */
export async function requestedFaults(userId: string, company: Company, requests: readonly ReviewRequest[]): Promise<Map<string, PayFault[]> | null> {
  const where = reviewedWhere(userId, company.id)
  const asked = await prisma.timeEntry.findMany({ where: { ...where, id: { in: requests.map(request => request.jobId) } }, select: reviewedSelect })
  const sameDays = await prisma.timeEntry.findMany({ where: { ...where, date: { in: asked.map(row => row.date) } }, select: reviewedSelect })
  const result = new Map<string, PayFault[]>()
  for (const { jobId, kinds } of requests) {
    const row = asked.find(candidate => candidate.id === jobId)
    const faults = row ? faultsOf(row, sameDays, company).filter(fault => kinds.includes(fault.kind)) : []
    if (faults.length === 0 || faults.length !== kinds.length) return null
    result.set(jobId, faults)
  }
  return result
}

/** Queda anotado en cada trabajo qué se pidió revisar (sin pisar una corrección que ya estaba abierta) */
export async function noteReviewAsked(userId: string, faults: ReadonlyMap<string, readonly PayFault[]>): Promise<void> {
  await prisma.$transaction([...faults].map(([id, list]) => {
    const text = `Pedí revisión por correo. ${list.map(fault => `${fault.name}: faltan $${fault.missing.toFixed(2)}`).join('; ')}`
    return prisma.timeEntry.updateMany({
      where: { id, userId, OR: [{ correctionPending: false }, { correctionNote: null }] },
      data: { correctionPending: true, correctionNote: correctionNote(text).slice(0, TEXT_LIMITS.correctionNote), correctionResolved: false, correctionResolvedNote: null },
    })
  }))
}
