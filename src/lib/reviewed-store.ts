// Los trabajos Por Hora cotejados con el reporte de pago: cuánto llevas para
// cobrar, qué no cumple lo acordado y cuáles ya cobraste. Todo se busca siempre
// con el userId de la sesión. Solo servidor.

import type { Prisma } from '@prisma/client'
import { prisma } from './prisma'
import { rateFor, type Company } from './companies'
import { correctionNote } from './correction-note'
import { toDateKey } from './date-keys'
import { TEXT_LIMITS } from './input'
import { getUserCompanies } from './company-store'
import { paidByPart, readPaidParts, round2, SAME_MONEY, sumParts, type PaidPart } from './job-pay'
import { payFaults, type DriveElsewhere, type FaultKind, type PayFault } from './pay-faults'
import { driveTimeInNote, guideOf } from './pay-guide'
import { unfilledSummary } from './pay-guide-store'
import { payPeriodOf } from './pay-schedule'
import { entrySelect, hourlyMatch } from './payroll-match'
import { compareTrip, savedTrip } from './payroll-report'
import { ticketsOf } from './review-tickets'
import { sumPaid, type OtherFault, type ReviewedJob, type ReviewedPay, type ReviewRequest, type SavedReview } from './reviewed-pay'

/** Por cobrar caben todos los de meses; de los cobrados se muestran los últimos */
const MAX_OPEN = 500
const MAX_COLLECTED = 60
export const MAX_COLLECT = MAX_OPEN
/** Tiempo para deshacer lo marcado cuando ya no queda nada por cobrar */
const JUST_COLLECTED_MS = 14 * 24 * 60 * 60 * 1000

const reviewedSelect = {
  id: true, date: true, startTime: true, duration: true, jobNumber: true, vehicle: true, observation: true, companyPaid: true, paidLines: true, driveHours: true,
  correctionPending: true, correctionNote: true, correctionResolved: true, emailedAt: true, collectedAt: true, tripPhotoCount: true, reconciledAt: true,
  reviewTickets: { where: { sentAt: { not: null } }, select: { number: true }, orderBy: { createdAt: 'desc' }, take: 1 },
  // Las fotos de su hoja del reporte: solo con ella se marca cobrado
  _count: { select: { reportPhotos: true } },
} satisfies Prisma.TimeEntrySelect

type ReviewedRow = Prisma.TimeEntryGetPayload<{ select: typeof reviewedSelect }>

const reviewedWhere = (userId: string, companyId: string) =>
  ({ userId, companyId, endTime: { not: null }, reconciledAt: { not: null }, companyPaid: { gt: 0 } }) satisfies Prisma.TimeEntryWhereInput

/** Cualquier trabajo terminado de la compañía: para pedir revisión de algo que la app no ve */
const finishedWhere = (userId: string, companyId: string) =>
  ({ userId, companyId, endTime: { not: null } }) satisfies Prisma.TimeEntryWhereInput

/** Ya se cotejó con el reporte de pago */
const isReviewed = (row: Pick<ReviewedRow, 'reconciledAt' | 'companyPaid'>) => row.reconciledAt !== null && (row.companyPaid ?? 0) > 0

const drivePaid = (row: ReviewedRow) => paidByPart(readPaidParts(row.paidLines) ?? []).drive?.amount ?? 0

/** Otro trabajo de ese día con un driving time que su nota no pide: puede ser el de este */
function driveElsewhereOf(row: Pick<ReviewedRow, 'id' | 'date'>, rows: readonly ReviewedRow[]): DriveElsewhere | null {
  const date = toDateKey(row.date)
  const other = rows.find(candidate => candidate.id !== row.id && toDateKey(candidate.date) === date && drivePaid(candidate) > 0 && !driveTimeInNote(candidate.observation)?.hours)
  return other ? { conf: other.jobNumber ?? 'otro trabajo', amount: drivePaid(other) } : null
}

function faultsOf(row: ReviewedRow, rows: readonly ReviewedRow[], company: Company): PayFault[] {
  // Ya lo corrigieron (lo que dice la hoja vieja no cuenta) o no se ha cotejado
  if (row.correctionResolved || !isReviewed(row)) return []
  // Las líneas guardadas no suman lo que pagaron: no se sabe qué falta de verdad
  const parts = readPaidParts(row.paidLines) ?? []
  if (Math.abs(sumParts(parts) - (row.companyPaid ?? 0)) >= SAME_MONEY) return []
  const date = toDateKey(row.date)
  const guide = guideOf(company, date, row.vehicle)
  return payFaults({
    rate: rateFor(company, date, row.vehicle),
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

/** Lo que queda anotado en el trabajo al pedir su revisión: el ticket y lo que se pidió */
const ASKED_NOTE = 'Pedí revisión por correo'
function askedNote(ticket: number, faults: readonly PayFault[]): string {
  return `${ASKED_NOTE} (ticket #${ticket}). ${faults.map(fault => (fault.missing > 0 ? `${fault.name}: faltan $${fault.missing.toFixed(2)}` : fault.name)).join('; ')}`
}

/** De lo que no cumple, lo que se pidió con el ticket según la nota del trabajo; null si la nota no es de ese ticket */
function askedKindsOf(note: string | null, ticket: number | null, faults: readonly PayFault[]): FaultKind[] | null {
  if (!note || ticket === null) return null
  const marker = `${ASKED_NOTE} (ticket #${ticket}). `
  const at = note.indexOf(marker)
  if (at < 0) return null
  const names = new Set(note.slice(at + marker.length).split('; ').map(part => part.replace(/: faltan \$[\d.]*$/, '').trim()))
  return faults.filter(fault => names.has(fault.name)).map(fault => fault.kind)
}

/** `rows`: los del mismo día, para ver si el driving time se pagó en otro trabajo */
function serializeRow(row: ReviewedRow, rows: readonly ReviewedRow[], company: Company): ReviewedJob {
  const date = toDateKey(row.date)
  const { start, end } = payPeriodOf(company, date)
  const faults = faultsOf(row, rows, company)
  const asked = row.correctionPending && !row.correctionResolved
  const ticket = row.reviewTickets[0]?.number ?? null
  return {
    id: row.id,
    date,
    startTime: row.startTime.toISOString(),
    jobNumber: row.jobNumber,
    vehicle: row.vehicle,
    paid: row.companyPaid ?? 0,
    faults,
    asked,
    ticket,
    askedKinds: asked ? askedKindsOf(row.correctionNote, ticket, faults) : null,
    gpsPhotos: row.tripPhotoCount,
    sheetPhotos: row._count.reportPhotos,
    emailedAt: row.emailedAt?.toISOString() ?? null,
    period: { start, end },
    reviewed: isReviewed(row),
    collected: row.collectedAt !== null,
  }
}

const MAX_FOUND = 8

/** Los trabajos terminados de la compañía cuyo número tiene lo escrito, el exacto primero */
export async function findJobsByNumber(userId: string, company: Company, query: string): Promise<ReviewedJob[]> {
  const typed = query.replaceAll(/[^A-Za-z0-9]/g, '')
  if (!typed) return []
  const where = finishedWhere(userId, company.id)
  const found = await prisma.timeEntry.findMany({
    where: { ...where, jobNumber: { contains: typed, mode: 'insensitive' } },
    select: reviewedSelect, orderBy: { startTime: 'desc' }, take: MAX_FOUND,
  })
  const sameDays = found.length === 0 ? [] : await prisma.timeEntry.findMany({ where: { ...reviewedWhere(userId, company.id), date: { in: found.map(row => row.date) } }, select: reviewedSelect })
  const exact = (row: ReviewedRow) => Number((row.jobNumber ?? '').replaceAll(/[^A-Za-z0-9]/g, '').toLowerCase() === typed.toLowerCase())
  return [...found].sort((a, b) => exact(b) - exact(a)).map(row => serializeRow(row, sameDays, company))
}

/** Un trabajo terminado de la compañía, para pedir su revisión desde el mismo trabajo */
export async function findJobById(userId: string, company: Company, jobId: string): Promise<ReviewedJob | null> {
  const row = await prisma.timeEntry.findFirst({ where: { ...finishedWhere(userId, company.id), id: jobId }, select: reviewedSelect })
  if (!row) return null
  const sameDay = await prisma.timeEntry.findMany({ where: { ...reviewedWhere(userId, company.id), date: row.date }, select: reviewedSelect })
  return serializeRow(row, sameDay, company)
}

export async function reviewedPayOf(userId: string, company: Company): Promise<ReviewedPay> {
  const where = reviewedWhere(userId, company.id)
  const [open, collected, unfilled, tickets] = await Promise.all([
    prisma.timeEntry.findMany({ where: { ...where, collectedAt: null }, select: reviewedSelect, orderBy: { startTime: 'desc' }, take: MAX_OPEN }),
    prisma.timeEntry.findMany({ where: { ...where, collectedAt: { not: null } }, select: reviewedSelect, orderBy: { startTime: 'desc' }, take: MAX_COLLECTED }),
    unfilledSummary(userId, company),
    ticketsOf(company.id),
  ])
  const rows = [...open, ...collected]
  const serialize = (row: ReviewedRow) => serializeRow(row, rows, company)
  const jobs = open.map(serialize)
  const since = Date.now() - JUST_COLLECTED_MS
  const justCollected = collected.some(row => row.collectedAt !== null && row.collectedAt.getTime() >= since)
  return { total: sumPaid(jobs), jobs, collected: collected.map(serialize), justCollected, unfilled, tickets }
}

/**
 * La revisión guardada de un trabajo ya cotejado: lo que dice su hoja (rehecho
 * con lo que se guardó de cada parte) frente a lo tuyo de ahora, con la misma
 * cuenta de la revisión del reporte. null si no se cotejó con sus líneas.
 */
export async function savedReviewOf(userId: string, jobId: string): Promise<SavedReview | null> {
  const row = await prisma.timeEntry.findFirst({
    where: { id: jobId, userId, endTime: { not: null }, reconciledAt: { not: null } },
    select: { ...entrySelect, correctionResolved: true, reviewTickets: reviewedSelect.reviewTickets },
  })
  const parts = readPaidParts(row?.paidLines)
  if (!row?.reconciledAt || !parts) return null
  const [companies, sameDay] = await Promise.all([
    getUserCompanies(userId),
    // Los del mismo día: el driving time de su nota puede estar pagado en otro
    row.companyId ? prisma.timeEntry.findMany({ where: { ...reviewedWhere(userId, row.companyId), date: row.date }, select: reviewedSelect }) : [],
  ])
  const trip = savedTrip(row.jobNumber ?? '', toDateKey(row.date), row.vehicle, parts)
  return {
    trip,
    comparison: compareTrip(trip, hourlyMatch(row, companies), driveElsewhereOf(row, sameDay)),
    reconciledAt: row.reconciledAt.toISOString(),
    resolved: row.correctionResolved,
    asked: row.correctionPending && !row.correctionResolved,
    ticket: row.reviewTickets[0]?.number ?? null,
  }
}

/** Lo que se dice al marcar cobrado uno sin la foto de la hoja del reporte */
export const SHEET_PHOTO_NEEDED = 'Un trabajo solo queda cobrado con la foto de la hoja del reporte de pago. Ponle la foto en su revisión y márcalo otra vez.'

/** De esos trabajos, cuántos no tienen la foto de la hoja del reporte */
export async function withoutSheetPhoto(userId: string, companyId: string, jobIds: readonly string[]): Promise<number> {
  const withPhoto = await prisma.timeEntry.count({ where: { ...reviewedWhere(userId, companyId), id: { in: [...jobIds] }, reportPhotos: { some: { userId } } } })
  return new Set(jobIds).size - withPhoto
}

/**
 * Marca (o desmarca) como cobrados trabajos ya revisados. Regla de seguridad:
 * solo queda cobrado el que tiene la foto de la hoja del reporte que lo
 * respalda. Devuelve cuántos cambió.
 */
export async function setCollected(userId: string, companyId: string, jobIds: readonly string[], collected: boolean): Promise<number> {
  const { count } = await prisma.timeEntry.updateMany({
    where: {
      ...reviewedWhere(userId, companyId),
      id: { in: [...jobIds] },
      ...(collected ? { collectedAt: null, reportPhotos: { some: { userId } } } : { collectedAt: { not: null } }),
    },
    data: { collectedAt: collected ? new Date() : null },
  })
  return count
}

/** Lo que escribiste tú: la app no lo puede comprobar y va como lo dices */
function otherFault({ text, missing, english }: OtherFault): PayFault {
  const amount = round2(missing)
  return {
    kind: 'other', name: text, paid: '', due: amount > 0 ? `faltan $${amount.toFixed(2)}` : '',
    paidValue: { hours: null, rate: null, amount: null }, dueValue: { hours: null, rate: null, amount: amount > 0 ? amount : null },
    missing: amount, sure: true, why: null, detail: english ?? text,
  }
}

/** Lo que se pide revisar en cada trabajo, junto con lo que pagaron */
export type RequestedFaults = ReadonlyMap<string, RequestedJob>

interface RequestedJob {
  faults: PayFault[]
  notAsked: FaultKind[]
  parts: PaidPart[]
  /** false: no se ha cotejado con el reporte y no se sabe lo que pagaron */
  reviewed: boolean
}

/**
 * Las fallas que se piden revisar, calculadas otra vez con lo guardado: al
 * correo no llega nada que no salga de los trabajos. null si alguna ya no está.
 */
export async function requestedFaults(userId: string, company: Company, requests: readonly ReviewRequest[]): Promise<RequestedFaults | null> {
  // Cualquier trabajo terminado: si no se ha cotejado, solo se puede pedir lo que escribiste
  const asked = await prisma.timeEntry.findMany({ where: { ...finishedWhere(userId, company.id), id: { in: requests.map(request => request.jobId) } }, select: reviewedSelect })
  const sameDays = await prisma.timeEntry.findMany({ where: { ...reviewedWhere(userId, company.id), date: { in: asked.map(row => row.date) } }, select: reviewedSelect })
  const result = new Map<string, RequestedJob>()
  for (const { jobId, kinds, other } of requests) {
    const row = asked.find(candidate => candidate.id === jobId)
    const all = row ? faultsOf(row, sameDays, company) : []
    const found = all.filter(fault => kinds.includes(fault.kind))
    if (!row || found.length !== kinds.length) return null
    // Lo que escribiste va además de lo que la app comprueba
    const faults = other ? [...found, otherFault(other)] : found
    if (faults.length === 0) return null
    result.set(jobId, {
      faults,
      notAsked: all.filter(fault => !kinds.includes(fault.kind)).map(fault => fault.kind),
      parts: isReviewed(row) ? readPaidParts(row.paidLines) ?? [] : [],
      reviewed: isReviewed(row),
    })
  }
  return result
}

/** Queda anotado en cada trabajo qué se pidió revisar (sin pisar una corrección que ya estaba abierta) */
export async function noteReviewAsked(userId: string, requested: RequestedFaults, ticket: number): Promise<void> {
  await prisma.$transaction([...requested].map(([id, { faults }]) => prisma.timeEntry.updateMany({
    where: { id, userId, OR: [{ correctionPending: false }, { correctionNote: null }] },
    data: { correctionPending: true, correctionNote: correctionNote(askedNote(ticket, faults)).slice(0, TEXT_LIMITS.correctionNote), correctionResolved: false, correctionResolvedNote: null },
  })))
}
