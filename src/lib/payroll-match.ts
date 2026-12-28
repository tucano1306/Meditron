// Busca en la app los trabajos de un reporte de pago por su número (Conf#), en
// Por Hora y en Por Pago, y guarda lo que pagaron en cada uno. Todo se busca
// siempre con el userId de la sesión. Solo servidor.
//
// El reporte es de una compañía (desde la que se abrió): solo se coteja, se
// guarda y se agrega en los trabajos de ella. Uno con ese número en otra
// compañía se muestra como de ella y no se toca, para no mezclar compañías.

import { Prisma } from '@prisma/client'
import { prisma } from './prisma'
import { agreementOf } from './agreed-pay'
import type { Company } from './companies'
import { addDaysToKey, dateKeyToUTC, toDateKey } from './date-keys'
import { getUserCompanies } from './company-store'
import { applyPayroll, fareCompanyOf, hasStarted, tooOld, type PayrollItemInput } from './fare-jobs'
import { cleanJobNumber, fareSettingsProblem, learnPlan, storedParkingFloor, type FareSettings, type PlanChange } from './fare-share'
import { fareSettingsOf } from './fare-store'
import { entryTotal, extrasPay, guaranteeFor, isRateAmount, readPaidParts, round2, sumParts } from './job-pay'
import { payPeriodOf, readSchedules } from './pay-schedule'
import { refreshTotals, touch, type Touched } from './pay-periods'
import { extrasOf, guideOf, vehicleFromReport } from './pay-guide'
import { jobInclude, serializeJob } from './payment-store'
import { jobOwed, type PaymentJob } from './payment-jobs'
import { PROOF_GONE, PROOF_NEEDS_UPDATE, REPORT_NEEDS_PHOTOS, usableProofs } from './pay-proof'
import {
  atVehicleRate, cashTipInReport, farePaidLines, filledJob, fillFrom, hourlyParts, isConsistent, modeOfTrip, unreadAmount,
  type AbsentJob, type HourlyMatch, type JobMatch, type JobMode, type PaymentMatch, type ReportTrip,
} from './payroll-report'
import { plainName } from './vehicle-presets'
import { getOrCreateWeekFromCalendarDate } from './week-utils'
import { floridaShiftToUTC } from './utils'

// ── Leer los trabajos ─────────────────────────────────────────────────────────

/** Lo que hace falta de un trabajo Por Hora para cotejarlo */
export const entrySelect = {
  id: true, date: true, startTime: true, endTime: true, duration: true, breakSeconds: true, correctionPending: true, jobNumber: true, companyId: true, weekId: true,
  calculatedAmount: true, companyPaid: true, paidAmount: true, driveHours: true, drivePay: true, gratuity: true, guaranteePay: true,
  paidLines: true, reconciledAt: true, tip: true, observation: true, vehicle: true,
} satisfies Prisma.TimeEntrySelect

export type HourlyRow = Prisma.TimeEntryGetPayload<{ select: typeof entrySelect }>
type PaymentRow = Prisma.PaymentEntryGetPayload<{ include: typeof jobInclude }>

/** Los números que hay en el campo: "#123456", "123456 / 123789" */
function numbersIn(jobNumber: string | null): string[] {
  if (!jobNumber) return []
  const whole = cleanJobNumber(jobNumber)
  const parts = jobNumber.split(/[^A-Za-z0-9-]+/).filter(Boolean)
  return [...new Set([whole, ...parts].filter((n): n is string => n !== null).map(n => n.toUpperCase()))]
}

/** Mismo largo y hasta dos dígitos distintos: pudo escribirse mal ("123465" por "123456") */
function looksLike(number: string, conf: string): boolean {
  return number.length === conf.length && [...number].filter((char, i) => char !== conf[i]).length <= 2
}

/** Sin número, o con uno casi igual: puede ser el viaje del reporte */
function couldBe(job: JobMatch, conf: string): boolean {
  const numbers = numbersIn(job.jobNumber)
  return numbers.length === 0 || numbers.some(number => looksLike(number, conf.toUpperCase()))
}

export function hourlyMatch(row: HourlyRow, companies: readonly Company[]): HourlyMatch {
  const date = toDateKey(row.date)
  const company = companies.find(c => c.id === row.companyId) ?? null
  return {
    mode: 'hourly',
    id: row.id,
    date,
    startTime: row.startTime.toISOString(),
    jobNumber: row.jobNumber,
    company: { id: row.companyId, name: company?.name ?? 'Por Hora', color: company?.color ?? '#37352f' },
    reconciled: row.reconciledAt !== null && row.paidLines !== null,
    paidBefore: row.companyPaid ?? row.paidAmount,
    duration: row.duration,
    calculatedAmount: row.calculatedAmount,
    companyPaid: row.companyPaid,
    driveHours: row.driveHours,
    drivePay: row.drivePay,
    gratuity: row.gratuity,
    guaranteePay: row.guaranteePay,
    paidLines: readPaidParts(row.paidLines),
    endTime: row.endTime?.toISOString() ?? null,
    breakSeconds: row.breakSeconds ?? 0,
    correctionPending: row.correctionPending,
    tip: row.tip,
    note: row.observation?.trim() || null,
    vehicle: row.vehicle?.trim() || null,
    ...agreementOf(company, date, row.vehicle?.trim() || null),
  }
}

function paymentMatch(row: PaymentRow, settings: ReadonlyMap<string, FareSettings>): PaymentMatch {
  const job: PaymentJob = serializeJob(row)
  const fare = job.companyId ? settings.get(job.companyId) ?? null : null
  return {
    mode: 'payment',
    id: job.id,
    date: job.date,
    startTime: job.startTime,
    jobNumber: job.jobNumber,
    company: { id: job.companyId, name: job.company?.name ?? 'Por Pago', color: job.company?.color ?? '#37352f' },
    reconciled: Boolean(job.fare?.reconciledAt),
    paidBefore: job.fare?.paidTotal ?? (job.paymentStatus === 'paid' ? jobOwed(job) : null),
    note: job.notes?.trim() || null,
    fareShare: fare !== null,
    registered: job.fare?.expectedPay ?? jobOwed(job),
    charges: job.fare?.charges ?? [],
    plan: fare?.plan ?? [],
    // El parking garantizado, si lo esperado lo trae: cada línea cuadra con el total
    parkingFloor: fare && job.fare ? storedParkingFloor(job.fare.charges, fare.plan, fare.parkingFloor, job.fare.expectedPay) : null,
  }
}

/** Los % de cada compañía de % del viaje del usuario */
async function fareSettingsByCompany(userId: string): Promise<{ id: string; name: string; settings: FareSettings }[]> {
  const rows = await prisma.payCompany.findMany({ where: { userId, payType: 'fare_share', archived: false }, orderBy: { createdAt: 'asc' } })
  return rows.flatMap(row => {
    const settings = fareSettingsOf(row)
    return settings ? [{ id: row.id, name: row.name, settings }] : []
  })
}

// ── De qué compañía es el reporte ────────────────────────────────────────────

/**
 * La compañía del reporte: la desde la que se abrió y, con su mismo nombre, ella
 * misma en el otro modo (Por Hora / Por Pago) o archivada. Los trabajos de
 * cualquier otra compañía no se tocan.
 */
export interface ReportOwner {
  readonly name: string
  readonly ids: ReadonlySet<string>
  /** El nombre de cada compañía del usuario, de los dos modos */
  readonly names: ReadonlyMap<string, string>
}

export async function reportOwnerOf(userId: string, companyId: string | null, hourly?: readonly Company[]): Promise<ReportOwner | null> {
  if (!companyId) return null
  const [own, pay] = await Promise.all([
    hourly ?? getUserCompanies(userId),
    prisma.payCompany.findMany({ where: { userId }, select: { id: true, name: true } }),
  ])
  const all = [...own.map(({ id, name }) => ({ id, name })), ...pay]
  const open = all.find(company => company.id === companyId)
  if (!open) return null
  const name = plainName(open.name)
  const same = all.filter(company => company.id === open.id || (name !== '' && plainName(company.name) === name))
  return { name: open.name, ids: new Set(same.map(company => company.id)), names: new Map(all.map(company => [company.id, company.name])) }
}

const isOwnersJob = (owner: ReportOwner, companyId: string | null) => companyId !== null && owner.ids.has(companyId)

/** Por qué no se guarda en un trabajo de otra compañía */
function inOtherCompany(other: string | null | undefined, owner: string): string {
  const where = other ? `Ese trabajo está en ${other}` : 'Ese trabajo no tiene compañía'
  return `${where} y el reporte es de ${owner}: no se guarda en otra compañía. Si es de ${owner}, ábrelo, pásalo con «Cambiar» en la tarjeta Compañía y lee otra vez el reporte.`
}

/** Un trabajo que no tenías se agrega solo en la compañía del reporte */
const addsOnlyIn = (owner: string) => `El reporte es de ${owner}: el trabajo se agrega solo en ${owner}`

/** Otro trabajo, de otra compañía (o sin ella), con ese mismo número: su compañía */
async function numberElsewhere(userId: string, conf: string, owner: ReportOwner): Promise<{ name: string | null } | null> {
  const where = { userId, jobNumber: { contains: conf, mode: 'insensitive' as const } }
  const [entries, jobs] = await Promise.all([
    prisma.timeEntry.findMany({ where, select: { jobNumber: true, companyId: true } }),
    prisma.paymentEntry.findMany({ where, select: { jobNumber: true, companyId: true } }),
  ])
  const number = conf.toUpperCase()
  const other = [...entries, ...jobs].find(row => numbersIn(row.jobNumber).includes(number) && !isOwnersJob(owner, row.companyId))
  if (!other) return null
  return { name: other.companyId ? owner.names.get(other.companyId) ?? null : null }
}

// ── Buscar ────────────────────────────────────────────────────────────────────

/** Trabajos del mismo día que se proponen cuando el número no está en la app */
const MAX_CANDIDATES = 3
const MAX_ABSENT = 40

export interface TripMatch {
  conf: string
  /** El trabajo con ese número, o null si no está */
  job: JobMatch | null
  /** Cuántos trabajos tuyos tienen ese número (más de uno: está repetido) */
  repeated: number
  /** Si no está: los de ese día que podrían ser */
  candidates: JobMatch[]
  /** Su número está en un trabajo de otra compañía: no se coteja, ni se guarda ni se agrega aquí */
  otherCompany?: { name: string; color: string } | null
}

export interface MatchResult {
  matches: TripMatch[]
  /** Trabajos por cobrar de esas semanas que no salen en las hojas */
  absent: AbsentJob[]
  /** Dónde se puede agregar un trabajo que no tienes */
  companies: Record<JobMode, { id: string; name: string }[]>
  /** Los % del reporte que no son los que tienes guardados */
  plans: { companyId: string; name: string; changes: PlanChange[] }[]
}

/** De los que tienen el número: el del mismo modo, del mismo día y sin pagar primero */
function bestOf(list: readonly JobMatch[], trip: ReportTrip): JobMatch | null {
  const mode = modeOfTrip(trip)
  const score = (job: JobMatch) => (job.mode === mode ? 4 : 0) + (job.date === trip.date ? 2 : 0) + (job.paidBefore === null ? 1 : 0)
  return [...list].sort((a, b) => score(b) - score(a) || a.startTime.localeCompare(b.startTime))[0] ?? null
}

/** Los trabajos por cada uno de sus números */
function byJobNumber(jobs: readonly JobMatch[]): Map<string, JobMatch[]> {
  const numbered = new Map<string, JobMatch[]>()
  for (const job of jobs) {
    for (const number of numbersIn(job.jobNumber)) numbered.set(number, [...(numbered.get(number) ?? []), job])
  }
  return numbered
}

/**
 * Busca cada viaje del reporte entre los trabajos del usuario de la compañía del
 * reporte (`openCompanyId`, de los dos modos) y junta lo que la app necesita para
 * cotejarlos. Uno con ese número en otra compañía sale como de ella. null: esa
 * compañía no es del usuario.
 */
export async function matchReport(userId: string, trips: readonly ReportTrip[], openCompanyId: string | null): Promise<MatchResult | null> {
  const confs = trips.map(trip => trip.conf.toUpperCase())
  const dates = [...new Set(trips.flatMap(trip => (trip.date ? [trip.date] : [])))].sort()
  const byNumber = confs.map(conf => ({ jobNumber: { contains: conf, mode: 'insensitive' as const } }))
  // El mismo día y, por si el viaje pasó de la medianoche, los de al lado
  const around = dates.length > 0
    ? [{ date: { in: [...new Set(dates.flatMap(date => [addDaysToKey(date, -1), date, addDaysToKey(date, 1)]))].map(dateKeyToUTC) } }]
    : []

  const [companies, fares, hourlyRows, paymentRows] = await Promise.all([
    getUserCompanies(userId),
    fareSettingsByCompany(userId),
    prisma.timeEntry.findMany({ where: { userId, endTime: { not: null }, OR: [...byNumber, ...around] }, select: entrySelect, orderBy: { startTime: 'asc' } }),
    prisma.paymentEntry.findMany({ where: { userId, completed: true, OR: [...byNumber, ...around] }, include: jobInclude, orderBy: { startTime: 'asc' } }),
  ])
  const owner = await reportOwnerOf(userId, openCompanyId, companies)
  if (!owner) return null
  const settings = new Map(fares.map(fare => [fare.id, fare.settings]))
  const everyJob: JobMatch[] = [
    ...hourlyRows.map(row => hourlyMatch(row, companies)),
    ...paymentRows.map(row => paymentMatch(row, settings)),
  ]
  // Solo los de la compañía del reporte; los de otras, para avisar dónde está ese número
  const jobs = everyJob.filter(job => isOwnersJob(owner, job.company.id))
  const elsewhere = byJobNumber(everyJob.filter(job => !isOwnersJob(owner, job.company.id)))

  const numbered = byJobNumber(jobs)
  const found = trips.map(trip => numbered.get(trip.conf.toUpperCase()) ?? [])
  const used = new Set(found.flat().map(job => job.id))

  const offered = new Set<string>()
  const matches: TripMatch[] = trips.map((trip, i) => {
    const job = bestOf(found[i], trip)
    if (job) return { conf: trip.conf, job, repeated: found[i].length, candidates: [], otherCompany: null }
    // Ese número es de un trabajo de otra compañía: no se propone otro ni se agrega
    const other = bestOf(elsewhere.get(trip.conf.toUpperCase()) ?? [], trip)
    if (other) return { conf: trip.conf, job: null, repeated: 0, candidates: [], otherCompany: { name: other.company.name, color: other.company.color } }
    if (!trip.date) return { conf: trip.conf, job: null, repeated: 0, candidates: [], otherCompany: null }
    const mode = modeOfTrip(trip)
    const at = trip.time ? floridaShiftToUTC(trip.date, trip.time, trip.time)?.start.getTime() ?? null : null
    const distance = (other: JobMatch) => (at === null ? 0 : Math.abs(new Date(other.startTime).getTime() - at))
    const candidates = jobs
      .filter(other => !used.has(other.id) && couldBe(other, trip.conf) && (other.date === trip.date || (at !== null && distance(other) <= 4 * 3600 * 1000)))
      .sort((a, b) => Number(b.mode === mode) - Number(a.mode === mode) || distance(a) - distance(b))
      .slice(0, MAX_CANDIDATES)
    candidates.forEach(candidate => offered.add(candidate.id))
    return { conf: trip.conf, job: null, repeated: 0, candidates, otherCompany: null }
  })

  // Lo que falta en las hojas, lo que se agrega y los % que se aprenden: solo de la compañía del reporte
  const absent = await absentJobs(userId, dates, owner.ids, companies, new Set([...used, ...offered]))
  const ownFares = fares.filter(fare => owner.ids.has(fare.id))

  return {
    matches,
    absent,
    companies: {
      hourly: companies.filter(c => !c.archived && owner.ids.has(c.id)).map(({ id, name }) => ({ id, name })),
      payment: ownFares.map(({ id, name }) => ({ id, name })),
    },
    plans: planChangesOf(trips, matches, ownFares),
  }
}

/** Trabajos terminados y por cobrar de los periodos de pago del reporte que no están en las hojas */
async function absentJobs(userId: string, dates: readonly string[], companyIds: ReadonlySet<string>, companies: readonly Company[], known: ReadonlySet<string>): Promise<AbsentJob[]> {
  if (dates.length === 0 || companyIds.size === 0) return []
  const hourly = companies.filter(c => companyIds.has(c.id) && c.trackJobNumber && c.trackCompanyPaid)
  const payIds = [...companyIds].filter(id => !companies.some(c => c.id === id))
  const payCompanies = payIds.length > 0
    ? await prisma.payCompany.findMany({ where: { userId, id: { in: payIds }, payType: 'fare_share' }, select: { id: true, paySchedules: true } })
    : []
  // Cada compañía con su periodo de pago; las de Por Pago sin frecuencia, de lunes a domingo
  const periodsOf = (owner: Parameters<typeof payPeriodOf>[0]) =>
    [...new Map(dates.map(date => payPeriodOf(owner, date)).map(range => [range.start, range])).values()]
  const between = (ranges: { start: string; end: string }[]) => ranges.map(r => ({ date: { gte: dateKeyToUTC(r.start), lte: dateKeyToUTC(r.end) } }))

  const [entries, payments] = await Promise.all([
    Promise.all(hourly.map(company => prisma.timeEntry.findMany({
      where: { userId, companyId: company.id, endTime: { not: null }, companyPaid: null, OR: between(periodsOf(company)) },
      select: entrySelect,
    }))),
    Promise.all(payCompanies.map(company => prisma.paymentEntry.findMany({
      where: {
        userId, completed: true, paymentStatus: 'pending', closedAt: { not: null }, companyId: company.id,
        OR: between(periodsOf({ paySchedules: readSchedules(company.paySchedules), weekStartsOn: 1 })),
      },
      include: jobInclude,
    }))),
  ])
  const list: AbsentJob[] = [
    ...entries.flat().map(row => {
      const match = hourlyMatch(row, companies)
      return { mode: 'hourly' as const, id: match.id, date: match.date, startTime: match.startTime, jobNumber: match.jobNumber, company: match.company, amount: round2(entryTotal(match, match.rate)) }
    }),
    ...payments.flat().map(row => {
      const job = serializeJob(row)
      return { mode: 'payment' as const, id: job.id, date: job.date, startTime: job.startTime, jobNumber: job.jobNumber, company: { name: job.company?.name ?? 'Por Pago', color: job.company?.color ?? '#37352f' }, amount: job.fare?.expectedPay ?? jobOwed(job) }
    }),
  ]
  return list.filter(job => !known.has(job.id)).sort((a, b) => b.startTime.localeCompare(a.startTime)).slice(0, MAX_ABSENT)
}

type FareOption = { id: string; name: string; settings: FareSettings }

/** Compañía Por Pago de un viaje: la del trabajo o, si no está en la app, la única que haya */
function payCompanyOf(match: TripMatch, fares: readonly FareOption[]): FareOption | null {
  if (match.job) return fares.find(fare => fare.id === match.job?.company.id) ?? null
  return fares.length === 1 ? fares[0] : null
}

/** Los % que usa el reporte frente a los guardados (solo con los viajes que se leyeron bien) */
function planChangesOf(trips: readonly ReportTrip[], matches: readonly TripMatch[], fares: readonly FareOption[]): MatchResult['plans'] {
  return fares.flatMap(fare => {
    const items = trips
      .filter((trip, i) => modeOfTrip(trip) === 'payment' && !trip.summary && isConsistent(trip) && payCompanyOf(matches[i], fares)?.id === fare.id)
      .map(trip => farePaidLines(trip.lines))
    const learned = learnPlan(fare.settings.plan, items)
    if (learned.changes.length === 0 || fareSettingsProblem({ ...fare.settings, plan: learned.plan })) return []
    return [{ companyId: fare.id, name: fare.name, changes: learned.changes }]
  })
}

// ── Guardar ───────────────────────────────────────────────────────────────────

export interface ApplyItem {
  trip: ReportTrip
  mode: JobMode
  /** El trabajo de la app; null: se agrega uno nuevo */
  jobId: string | null
  /** Se eligió a mano (tenía otro número o ninguno): se le pone este */
  link: boolean
  /** Compañía en la que se agrega */
  companyId: string | null
  /** Anotar el driving time y la propina que faltan */
  fill: boolean
  /** La propina en cash es la que paga la compañía: deja de contar como cash */
  sameTip: boolean
  /** El driving time de su nota lo paga la hoja en otro trabajo de ese día */
  driveMoved: boolean
}

export type ApplyOutcome = { conf: string; ok: true; created: boolean } | { conf: string; ok: false; error: string }

const fail = (conf: string, error: string): ApplyOutcome => ({ conf, ok: false, error })
const GONE = 'Ese trabajo ya no existe'

/** Lo pagado en un trabajo Por Hora que ya tienes */
async function payEntry(userId: string, owner: ReportOwner, item: ApplyItem, companies: readonly Company[], now: Date, touched: Touched): Promise<ApplyOutcome> {
  const { trip } = item
  const row = await prisma.timeEntry.findFirst({ where: { id: item.jobId ?? '', userId, endTime: { not: null } }, select: entrySelect })
  if (!row) return fail(trip.conf, GONE)
  // Lo que paga una compañía no se guarda en un trabajo de otra
  if (!isOwnersJob(owner, row.companyId)) return fail(trip.conf, inOtherCompany(row.companyId ? owner.names.get(row.companyId) : null, owner.name))
  // Con lo acordado puesto (hora y propina del vehículo, driving time de la nota y horas garantizadas) más lo que pagó la hoja y no estaba
  const own = hourlyMatch(row, companies)
  const match = filledJob(own, trip, item.driveMoved)
  const parts = hourlyParts(trip.lines)
  const fill = item.fill && extrasPay(match) !== extrasPay(row)
  const tracksVehicle = companies.some(c => c.id === row.companyId && c.trackVehicle)
  const vehicleData = tracksVehicle && !row.vehicle && match.vehicle ? { vehicle: match.vehicle } : null
  // El vehículo sale de la hoja y puede tener otra hora: lo que seguía la tarifa pasa a la suya (con overtime, el recálculo)
  const rebased = vehicleData && !fill && !own.overtime ? atVehicleRate(own, vehicleData.vehicle) : null
  const paid = sumParts(parts)
  const tipMoved = item.sameTip && cashTipInReport(own, trip) !== null
  await prisma.timeEntry.updateMany({
    where: { id: row.id, userId },
    data: {
      companyPaid: paid,
      paidAmount: paid,
      companyPaidDate: now,
      paidLines: parts as unknown as Prisma.InputJsonValue,
      reconciledAt: now,
      ...(item.link || !row.jobNumber ? { jobNumber: trip.conf } : {}),
      ...vehicleData,
      // Con overtime el monto lo pone el recálculo de abajo, con estos extras
      ...(fill ? { ...extrasOf(match), ...(match.overtime ? {} : { calculatedAmount: round2(entryTotal(match, match.rate)) }) } : {}),
      ...(rebased ? { ...extrasOf(rebased), calculatedAmount: round2(entryTotal(rebased, rebased.rate)) } : {}),
      ...(tipMoved ? { tip: 0 } : {}),
    },
  })
  touch(touched, row.weekId, row.companyId, match.date)
  return { conf: trip.conf, ok: true, created: false }
}

/** Un trabajo Por Hora que no tenías: se agrega con lo que dice el reporte */
async function createEntry(userId: string, owner: ReportOwner, item: ApplyItem, companies: readonly Company[], now: Date, touched: Touched): Promise<ApplyOutcome> {
  const { trip } = item
  const company = companies.find(c => c.id === item.companyId && !c.archived)
  if (!company) return fail(trip.conf, 'Elige la compañía en la que se agrega')
  if (!owner.ids.has(company.id)) return fail(trip.conf, addsOnlyIn(owner.name))
  if (!trip.date || !trip.time) return fail(trip.conf, 'Falta el día o la hora para agregarlo')
  if (!hasStarted(trip.date, trip.time) || tooOld(trip.date)) return fail(trip.conf, 'Revisa la fecha del trabajo')
  const start = floridaShiftToUTC(trip.date, trip.time, trip.time)?.start
  if (!start) return fail(trip.conf, 'Revisa la hora del trabajo')
  // Ya se agregó (p. ej. se guardó dos veces): se actualiza ese
  const existing = await prisma.timeEntry.findFirst({ where: { userId, companyId: company.id, jobNumber: trip.conf, endTime: { not: null } }, select: { id: true } })
  if (existing) return payEntry(userId, owner, { ...item, jobId: existing.id }, companies, now, touched)
  // Ese número ya es de un trabajo de otra compañía: se arregla allá, no se duplica aquí
  const other = await numberElsewhere(userId, trip.conf, owner)
  if (other) return fail(trip.conf, inOtherCompany(other.name, owner.name))

  const parts = hourlyParts(trip.lines)
  const paid = sumParts(parts)
  const hours = trip.durationHours ?? parts.find(part => part.part === 'hours')?.hours ?? 1
  const seconds = Math.min(24 * 3600, Math.max(60, Math.round(hours * 3600)))
  // Los extras del reporte van aparte; lo demás es el pago de las horas, con las garantizadas si duró menos
  const extras = fillFrom({ duration: seconds, calculatedAmount: paid }, 0, parts)
  const vehicle = company.trackVehicle ? vehicleFromReport(trip.vehicle) : null
  const guide = guideOf(company, trip.date, vehicle)
  const guarantee = guide ? guaranteeFor(seconds, guide.rate, guide.minHours) : 0
  const hoursPay = paid - (extras?.drivePay ?? 0) - (extras?.gratuity ?? 0)
  const guaranteePay = guide && guarantee > 0 && isRateAmount(hoursPay - guarantee, seconds, guide.rate) ? guarantee : null
  const [year, month, day] = trip.date.split('-').map(Number)
  const week = await getOrCreateWeekFromCalendarDate(year, month, day, userId)
  await prisma.timeEntry.create({
    data: {
      userId,
      companyId: company.id,
      weekId: week.id,
      startTime: start,
      endTime: new Date(start.getTime() + seconds * 1000),
      duration: seconds,
      breakSeconds: 0,
      date: dateKeyToUTC(trip.date),
      jobNumber: trip.conf,
      vehicle,
      driveHours: extras?.driveHours ?? 0,
      drivePay: extras?.drivePay ?? 0,
      gratuity: extras?.gratuity ?? 0,
      guaranteePay,
      calculatedAmount: paid,
      companyPaid: paid,
      paidAmount: paid,
      companyPaidDate: now,
      paidLines: parts as unknown as Prisma.InputJsonValue,
      reconciledAt: now,
    },
  })
  touch(touched, week.id, company.id, trip.date)
  return { conf: trip.conf, ok: true, created: true }
}

async function applyHourly(userId: string, owner: ReportOwner, companies: readonly Company[], items: readonly ApplyItem[]): Promise<ApplyOutcome[]> {
  if (items.length === 0) return []
  const now = new Date()
  const touched: Touched = { weekIds: new Set(), days: new Map() }
  const outcomes: ApplyOutcome[] = []
  for (const item of items) {
    // Si uno falla, los demás se guardan y los totales se recalculan igual
    try {
      outcomes.push(await (item.jobId ? payEntry : createEntry)(userId, owner, item, companies, now, touched))
    } catch (error) {
      console.error('Error saving payroll job:', error)
      outcomes.push(fail(item.trip.conf, 'No se pudo guardar. Intenta otra vez.'))
    }
  }
  await refreshTotals(userId, companies, touched)
  return outcomes
}

async function applyPayments(userId: string, owner: ReportOwner, items: readonly ApplyItem[], learnFor: ReadonlySet<string>, proofIds: readonly string[] | undefined): Promise<ApplyOutcome[]> {
  if (items.length === 0) return []
  // Lo de Por Pago queda cobrado: solo con la foto de las hojas del reporte, guardada al leerlas
  let problem: string | null = null
  if (proofIds === undefined) problem = PROOF_NEEDS_UPDATE
  else if (proofIds.length === 0) problem = REPORT_NEEDS_PHOTOS
  const proofs = problem ? null : await usableProofs(prisma, userId, proofIds ?? [], 'report', owner.ids)
  if (!problem && !proofs) problem = PROOF_GONE
  if (problem || !proofs) return items.map(item => fail(item.trip.conf, problem ?? PROOF_GONE))
  const outcomes: ApplyOutcome[] = []
  const groups = new Map<string, PayrollItemInput[]>()
  for (const { trip, jobId, link, companyId } of items) {
    const job = jobId ? await prisma.paymentEntry.findFirst({ where: { id: jobId, userId, completed: true }, select: { companyId: true } }) : null
    if (jobId && !job) {
      outcomes.push(fail(trip.conf, GONE))
      continue
    }
    // Lo que paga una compañía no se guarda en un trabajo de otra
    if (job && !isOwnersJob(owner, job.companyId)) {
      outcomes.push(fail(trip.conf, inOtherCompany(job.companyId ? owner.names.get(job.companyId) : null, owner.name)))
      continue
    }
    const target = job ? job.companyId : companyId
    if (!target) {
      outcomes.push(fail(trip.conf, 'Elige la compañía en la que se agrega'))
      continue
    }
    if (!owner.ids.has(target)) {
      outcomes.push(fail(trip.conf, addsOnlyIn(owner.name)))
      continue
    }
    if (!job) {
      // Ese número ya es de un trabajo de otra compañía: se arregla allá, no se duplica aquí
      const other = await numberElsewhere(userId, trip.conf, owner)
      if (other) {
        outcomes.push(fail(trip.conf, inOtherCompany(other.name, owner.name)))
        continue
      }
    }
    if (!jobId && trip.date && trip.time && (!hasStarted(trip.date, trip.time) || tooOld(trip.date))) {
      outcomes.push(fail(trip.conf, 'Revisa la fecha del trabajo'))
      continue
    }
    if (jobId && link) await prisma.paymentEntry.updateMany({ where: { id: jobId, userId }, data: { jobNumber: trip.conf } })
    groups.set(target, [...(groups.get(target) ?? []), {
      conf: trip.conf, jobId, date: trip.date, time: trip.time, durationHours: trip.durationHours,
      pickup: trip.pickup, dropoff: trip.dropoff, lines: farePaidLines(trip.lines),
    }])
  }

  for (const [companyId, group] of groups) {
    const company = await fareCompanyOf(userId, companyId)
    if (!company) {
      outcomes.push(...group.map(item => fail(item.conf, 'Esta compañía no paga un % del viaje: anota el pago en Cobros')))
      continue
    }
    let learned: FareSettings | null = null
    if (learnFor.has(companyId)) {
      const next = learnPlan(company.settings.plan, group.map(item => item.lines))
      const candidate: FareSettings = { ...company.settings, plan: next.plan }
      if (next.changes.length > 0 && !fareSettingsProblem(candidate)) learned = candidate
    }
    const applied = await applyPayroll(userId, company, 'me', group, learned, proofs)
    outcomes.push(...applied.map(outcome => (outcome.ok ? { conf: outcome.conf, ok: true as const, created: outcome.created } : outcome)))
  }
  return outcomes
}

/**
 * Guarda lo pagado en cada trabajo del reporte, en el modo en que esté, solo en
 * los de la compañía del reporte (`companyId`). Los de Por Pago quedan cobrados
 * con las fotos de las hojas (`proofIds`, undefined: una versión de antes de la
 * app). null: esa compañía no es del usuario.
 */
export async function applyReport(userId: string, companyId: string, items: readonly ApplyItem[], learnFor: ReadonlySet<string>, proofIds?: readonly string[]): Promise<ApplyOutcome[] | null> {
  const companies = await getUserCompanies(userId)
  const owner = await reportOwnerOf(userId, companyId, companies)
  if (!owner) return null
  // Las líneas no suman el Trip Total: falta una por leer y parecería que no la pagaron
  const unread = items.filter(item => unreadAmount(item.trip) !== null)
  const ready = items.filter(item => !unread.includes(item))
  const hourly = await applyHourly(userId, owner, companies, ready.filter(item => item.mode === 'hourly'))
  const payments = await applyPayments(userId, owner, ready.filter(item => item.mode === 'payment'), new Set([...learnFor].filter(id => owner.ids.has(id))), proofIds)
  return [...hourly, ...payments, ...unread.map(item => fail(item.trip.conf, 'Las líneas no suman el Trip Total de la hoja: corrígelas antes de guardar'))]
}
