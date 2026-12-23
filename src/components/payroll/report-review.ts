// El estado de la revisión de un reporte de pago: qué se hace con cada viaje
// (cotejarlo con el trabajo de su número, con otro que elijas, agregarlo o
// dejarlo), su auditoría y la cuenta que resulta. Sin React ni servidor.

import type { SheetPay } from '@/lib/agreed-pay'
import { entryTotal, extrasPay, paidByPart, round2 } from '@/lib/job-pay'
import type { DriveElsewhere } from '@/lib/pay-faults'
import { driveTimeInNote } from '@/lib/pay-guide'
import { auditTrip, NOT_CONFIRMED, type Audit, type AuditConfirm } from '@/lib/payroll-audit'
import {
  alreadySaved, compareTrip, driveMoved, hourlyParts, modeOfTrip, sheetTotal, tripTotal, unreadAmount,
  type Comparison, type JobMatch, type JobMode, type ReportTrip,
} from '@/lib/payroll-report'
import type { MatchResult, TripMatch } from '@/lib/payroll-match'

export interface ReviewItem {
  /** Como se leyó de la hoja, sin lo que corregiste a mano */
  read: ReportTrip
  trip: ReportTrip
  match: TripMatch
  /** El trabajo con el que se coteja: el de su número o el que elegiste */
  job: JobMatch | null
  /** Lo elegiste tú (se le pone este número) */
  linked: boolean
  /** No está en la app y quieres agregarlo */
  create: boolean
  /** Compañía y modo en que se agrega */
  createIn: { mode: JobMode; companyId: string } | null
  /** Otro trabajo de ese día en el que el reporte paga un driving time que no es suyo */
  driveElsewhere: DriveElsewhere | null
  /** Lo que ya confirmaste en la auditoría */
  confirmed: AuditConfirm
  selected: boolean
}

/** Un trabajo con su cuenta y su auditoría */
export interface ReviewedItem {
  item: ReviewItem
  comparison: Comparison | null
  audit: Audit
}

export type ReviewGroup = 'confirm' | 'differs' | 'unknown' | 'matches'

/** Dónde se agrega por defecto: la compañía abierta si es de ese modo, o la única/primera que haya */
function defaultTarget(trip: ReportTrip, companies: MatchResult['companies'], openCompanyId: string, usual: ReadonlyMap<JobMode, string>): ReviewItem['createIn'] {
  const mode = modeOfTrip(trip) ?? 'hourly'
  const options = companies[mode]
  const companyId = options.find(c => c.id === openCompanyId)?.id ?? usual.get(mode) ?? options[0]?.id
  return companyId ? { mode, companyId } : null
}

const sameData = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

/** Los viajes de las hojas, con los montos que ya habías corregido a mano (si la hoja dice lo mismo que antes) */
export function keepCorrections(reads: readonly ReportTrip[], before: readonly ReviewItem[]): ReportTrip[] {
  const known = new Map(before.map(item => [item.trip.conf, item]))
  return reads.map(read => {
    const item = known.get(read.conf)
    return item && sameData(item.read, read) ? item.trip : read
  })
}

/** Lo tuyo que confirmas en la auditoría: si cambia, hay que volver a mirarlo */
function mineOf(job: JobMatch | null): unknown {
  // El parking garantizado solo si lo hay: lo ya confirmado sin él sigue igual
  if (job?.mode === 'payment') return [job.id, job.date, job.startTime, job.registered, job.charges, job.plan, ...(job.parkingFloor ? [job.parkingFloor] : [])]
  if (job?.mode !== 'hourly') return null
  return [job.id, job.startTime, job.endTime, job.duration, job.breakSeconds, job.rate, job.vehicleRates ?? [], job.vehicle, job.gratuities, job.minHours, round2(entryTotal(job, job.rate) - extrasPay(job)), job.correctionPending]
}

const cashTipOf = (job: JobMatch | null) => (job?.mode === 'hourly' ? job.tip : null)

/** Pone en el viaje recién buscado lo que ya habías elegido y confirmado */
function carryOver(before: ReviewItem, fresh: ReviewItem, companies: MatchResult['companies']): ReviewItem {
  const linkedJob = before.linked && !fresh.job ? fresh.match.candidates.find(candidate => candidate.id === before.job?.id) ?? null : null
  const job = fresh.job ?? linkedJob
  const target = before.createIn
  return {
    ...fresh,
    job,
    linked: linkedJob !== null,
    create: job === null && before.create,
    createIn: target && companies[target.mode].some(company => company.id === target.companyId) ? target : fresh.createIn,
    confirmed: {
      sheet: before.confirmed.sheet && sameData(before.trip, fresh.trip),
      mine: before.confirmed.mine && sameData(mineOf(before.job), mineOf(job)),
      sameTip: cashTipOf(before.job) === cashTipOf(job) ? before.confirmed.sameTip : null,
    },
  }
}

/** Otro viaje de ese día con un driving time que su trabajo no tiene anotado: puede ser el de este */
function driveElsewhereOf(trip: ReportTrip, trips: readonly ReportTrip[], result: MatchResult): DriveElsewhere | null {
  if (trip.date === null) return null
  for (const [i, other] of trips.entries()) {
    const amount = other !== trip && other.date === trip.date ? paidByPart(hourlyParts(other.lines)).drive?.amount ?? 0 : 0
    if (amount > 0 && !driveTimeInNote(result.matches[i].job?.note)?.hours) return { conf: other.conf, amount }
  }
  return null
}

interface ReviewInput {
  /** Los viajes como se leyeron y como quedan con tus correcciones, en el mismo orden */
  reads: readonly ReportTrip[]
  trips: readonly ReportTrip[]
  result: MatchResult
  openCompanyId: string
  /** La revisión que ya tenías: no se pierde lo que elegiste y confirmaste */
  before?: readonly ReviewItem[]
}

export function buildReview({ reads, trips, result, openCompanyId, before = [] }: ReviewInput): ReviewItem[] {
  const known = new Map(before.map(item => [item.trip.conf, item]))
  // La compañía de los demás trabajos del reporte, para proponerla en los que no están
  const usual = new Map<JobMode, string>()
  for (const { job } of result.matches) if (job?.company.id && !usual.has(job.mode)) usual.set(job.mode, job.company.id)
  return trips.map((trip, i) => {
    const match = result.matches[i]
    const fresh: ReviewItem = {
      read: reads[i], trip, match, job: match.job, linked: false, create: false,
      createIn: defaultTarget(trip, result.companies, openCompanyId, usual),
      driveElsewhere: driveElsewhereOf(trip, trips, result),
      confirmed: NOT_CONFIRMED,
      selected: false,
    }
    const previous = known.get(trip.conf)
    const carried = previous ? carryOver(previous, fresh, result.companies) : fresh
    // Su número es de un trabajo de otra compañía: no se agrega aquí
    const item = match.otherCompany ? { ...carried, create: false } : carried
    // Si lo habías desmarcado estando listo, se queda desmarcado
    const unchecked = previous !== undefined && !previous.selected && isReady(previous) && !isSaved(previous)
    return { ...item, selected: isReady(item) && !isSaved(item) && !unchecked }
  })
}

/** En Por Pago lo pagado solo se guarda aquí en las compañías de % del viaje */
export function savesHere(job: JobMatch): boolean {
  return job.mode === 'hourly' || job.fareShare
}

/** Su número es de un trabajo de otra compañía: lo de este reporte no se guarda ni se agrega ahí */
export const inOtherCompany = (item: ReviewItem) => item.job === null && Boolean(item.match.otherCompany)

export function canSave(item: ReviewItem): boolean {
  if (item.trip.lines.length === 0) return false
  if (item.job) return savesHere(item.job)
  if (inOtherCompany(item)) return false
  return item.create && item.createIn !== null && item.trip.date !== null && item.trip.time !== null
}

export function isSaved(item: ReviewItem): boolean {
  return item.job !== null && alreadySaved(item.job, tripTotal(item.trip))
}

/** Es uno de tus trabajos, o puede serlo, y todavía no se guarda lo que pagaron */
export function needsSaving(item: ReviewItem): boolean {
  if (item.trip.lines.length === 0 || isSaved(item) || inOtherCompany(item)) return false
  return item.job ? savesHere(item.job) : item.match.candidates.length > 0
}

export function comparisonOf(item: ReviewItem): Comparison | null {
  if (!item.job) return null
  const comparison = compareTrip(item.trip, item.job, item.driveElsewhere)
  // Falta leer una línea: lo que parece que no pagaron puede ser esa
  return unreadAmount(item.trip) === null ? comparison : { ...comparison, faults: [], reasons: [], claim: 0 }
}

/** El driving time de su nota lo paga la hoja en otro trabajo: no se anota en este */
export function isDriveMoved({ job, trip, driveElsewhere }: ReviewItem): boolean {
  return job !== null && driveMoved(job, trip, driveElsewhere)
}

export function reviewed(item: ReviewItem): ReviewedItem {
  const comparison = comparisonOf(item)
  const { trip, job, linked, match, driveElsewhere, confirmed } = item
  return { item, comparison, audit: auditTrip({ trip, job, comparison, linked, repeated: match.repeated, driveElsewhere, confirmed }) }
}

/** Lo que dice la hoja de un trabajo, para verlo en su tarjeta */
export function sheetPayOf({ item, audit }: ReviewedItem): SheetPay {
  const { trip, confirmed } = item
  return {
    vehicle: trip.vehicle, lines: trip.lines, printedTotal: trip.printedTotal,
    driveMoved: isDriveMoved(item),
    sameTip: confirmed.sameTip,
    trusted: audit.unread === null && (!audit.needs.includes('sheet') || confirmed.sheet),
  }
}

/** Se puede guardar: pasó la auditoría y no falta nada */
export function isReady(item: ReviewItem): boolean {
  return canSave(item) && reviewed(item).audit.verdict !== 'pending'
}

/** Cambia un trabajo de la revisión: se marca solo al quedar listo y se desmarca si deja de estarlo */
export function changeItem(item: ReviewItem, patch: Partial<ReviewItem>): ReviewItem {
  const next = { ...item, ...patch }
  if (!isReady(next)) return { ...next, selected: false }
  return patch.selected === undefined && !isReady(item) ? { ...next, selected: !isSaved(next) } : next
}

/** Los que esperan una confirmación no cambian de grupo al dársela: se quedan donde los estás viendo */
export function groupOf({ item, comparison, audit }: ReviewedItem): ReviewGroup {
  if (!comparison || item.linked) return 'unknown'
  if (audit.unread !== null || audit.needs.length > 0 || audit.cashTip !== null) return 'confirm'
  return comparison.status === 'match' ? 'matches' : 'differs'
}

export interface ReviewTotals {
  paid: number
  /** Lo registrado y lo pagado de los trabajos que están en la app (para la diferencia) */
  registered: number
  compared: number
  comparedCount: number
  /** Los que están en la app pero les falta leer una línea: no entran en la diferencia */
  unreadCount: number
  diff: number
  /** Trabajos revisados, los que esperan tu confirmación y lo que pagaron de menos, comprobado o no */
  checked: number
  pending: number
  proven: { count: number; amount: number }
  unproven: { count: number; amount: number }
}

export function reviewTotals(items: readonly ReviewedItem[]): ReviewTotals {
  let paid = 0, registered = 0, compared = 0, comparedCount = 0, unreadCount = 0, pending = 0
  const proven = { count: 0, amount: 0 }
  const unproven = { count: 0, amount: 0 }
  for (const { item, comparison, audit } of items) {
    paid += sheetTotal(item.trip)
    if (!comparison) continue
    if (audit.verdict === 'pending') pending++
    if (audit.unread !== null) { unreadCount++; continue }
    if (comparison.claim > 0) {
      const side = audit.verdict === 'proven' ? proven : unproven
      side.count++
      side.amount = round2(side.amount + comparison.claim)
    }
    registered += comparison.registered
    compared += comparison.paid
    comparedCount++
  }
  return { paid: round2(paid), registered: round2(registered), compared: round2(compared), comparedCount, unreadCount, diff: round2(compared - registered), checked: comparedCount + unreadCount - pending, pending, proven, unproven }
}
