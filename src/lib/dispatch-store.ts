// Los trabajos que llegan por correo (LPC Transportation, Dignitary): la
// dirección de Meditron de cada usuario, guardar lo que trae cada correo como
// trabajo próximo de su compañía y, al darle Comenzar, crear el trabajo de la
// app (Por Pago o Por Hora). Cada trabajo es de una sola compañía: la de la
// clase del vehículo (carro o bus) o la que eligió el chofer, nunca de dos.
// Todo se busca con el userId de la sesión o el de la dirección. Solo servidor.

import { randomInt } from 'node:crypto'
import { Prisma, type DispatchInbox, type UpcomingJob } from '@prisma/client'
import { prisma } from './prisma'
import { billingOf, collectOf, sourceName, vehicleTypeLabel, type DispatchJob, type VehicleClass } from './dispatch-mail'
import { getFloridaDateComponents, getFloridaDateString, floridaWallTimeToUTC } from './utils'
import { addMinutesToTime, fareCompanyOf, jobNumberTaken, saveFareJob } from './fare-jobs'
import { fareRowData, fareSettingsOf } from './fare-store'
import { getUserCompanies, loadCompanies } from './company-store'
import { rateFor, type Company } from './companies'
import { getOrCreateWeek } from './week-utils'
import { vehicleFromReport } from './vehicle-kind'
import { plainName } from './vehicle-presets'
import { upcomingRepeats } from './repeat-clients-store'
import type { RepeatSummary } from './repeat-clients'
import { routeStopsOf, type RouteStop } from './route-stops'
import { isMissingTable } from './dispatch-schema'
import { NO_RATINGS, type PassengerRatingView } from './passenger-rating'
import { passengerRatings } from './passenger-rating-store'

type Result<T> = { ok: true; value: T } | { ok: false; error: string; status?: number }

// ── El buzón de Meditron ──────────────────────────────────────────────────────

export interface MailboxConfig {
  host: string
  port: number
  user: string
  password: string
}

/**
 * La cuenta donde llegan los correos reenviados. Por defecto la de Gmail que ya
 * envía los correos de la app (GMAIL_USER + GMAIL_APP_PASSWORD, que también
 * sirve para leer por IMAP); si no, IMAP_HOST, IMAP_PORT, IMAP_USER e
 * IMAP_PASSWORD. Sin ella no se reciben trabajos.
 */
export function mailboxConfig(): MailboxConfig | null {
  const portSetting = Number(process.env.IMAP_PORT || 993)
  const port = Number.isInteger(portSetting) && portSetting > 0 ? portSetting : 993
  const make = (host: string | undefined, user: string | undefined, password: string | undefined): MailboxConfig | null =>
    // Las contraseñas de aplicación de Google se muestran con espacios
    host && user && password ? { host, port, user, password: password.replaceAll(' ', '') } : null
  // Un buzón cualquiera por IMAP
  const imapUser = process.env.IMAP_USER?.trim()
  if (imapUser) return make(process.env.IMAP_HOST?.trim(), imapUser, process.env.IMAP_PASSWORD)
  // El Gmail de la app (el mismo que envía los correos), con su contraseña de aplicación
  const gmailUser = process.env.GMAIL_USER?.trim()
  const gmailPassword = process.env.IMAP_PASSWORD || process.env.GMAIL_APP_PASSWORD
  if (gmailUser && gmailPassword) return make(process.env.IMAP_HOST?.trim() || 'imap.gmail.com', gmailUser, gmailPassword)
  // O ese Gmail puesto como SMTP: la misma contraseña sirve para leer
  if (/^smtp\.(?:gmail|googlemail)\.com$/i.test(process.env.SMTP_HOST?.trim() ?? '')) return make('imap.gmail.com', process.env.SMTP_USER?.trim(), process.env.SMTP_PASS)
  return null
}

const TOKEN_LENGTH = 12
// Sin l, o, 0 ni 1: se confunden al copiarla a mano
const TOKEN_CHARS = 'abcdefghijkmnpqrstuvwxyz23456789'
const TOKEN_TEXT = /^[a-z0-9]{8,40}$/

function newToken(): string {
  return Array.from({ length: TOKEN_LENGTH }, () => TOKEN_CHARS[randomInt(TOKEN_CHARS.length)]).join('')
}

/** "{local}+{token}@{dominio}" de la cuenta, o DISPATCH_ADDRESS ("trabajos+{token}@midominio.com") */
function addressShape(): { prefix: string; suffix: string; gmail: boolean } | null {
  const template = process.env.DISPATCH_ADDRESS?.trim().toLowerCase()
  if (template?.includes('{token}')) {
    const [prefix, suffix] = template.split('{token}')
    return { prefix, suffix, gmail: false }
  }
  const user = mailboxConfig()?.user.toLowerCase()
  const at = user?.lastIndexOf('@') ?? -1
  if (!user || at <= 0) return null
  const local = user.slice(0, at).split('+')[0]
  const domain = user.slice(at + 1)
  return { prefix: `${local}+`, suffix: `@${domain}`, gmail: domain === 'gmail.com' || domain === 'googlemail.com' }
}

/** La dirección de Meditron de un usuario (null si el buzón no está configurado) */
export function dispatchAddressOf(token: string): string | null {
  const shape = addressShape()
  return shape ? `${shape.prefix}${token}${shape.suffix}` : null
}

/**
 * El token de la dirección de Meditron a la que llegó el correo (Delivered-To,
 * To…). En Gmail los puntos del nombre y las mayúsculas no cuentan.
 */
export function tokenFromAddresses(addresses: readonly string[]): string | null {
  const shape = addressShape()
  if (!shape) return null
  const squash = (text: string) => (shape.gmail ? text.replaceAll('.', '') : text)
  const prefix = squash(shape.prefix)
  for (const raw of addresses) {
    for (const found of raw.toLowerCase().match(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/g) ?? []) {
      if (!found.endsWith(shape.suffix)) continue
      const local = squash(found.slice(0, -shape.suffix.length))
      if (!local.startsWith(prefix)) continue
      const token = local.slice(prefix.length)
      if (TOKEN_TEXT.test(token)) return token
    }
  }
  return null
}

// ── La dirección de cada usuario ─────────────────────────────────────────────

function isUniqueError(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002'
}

/** La tabla todavía no existe (falta aplicar la migración en la base de datos) */
export { isMissingTable } from './dispatch-schema'

// Los dos despachan con la cuenta de Larry's ("larrysprivate"): sus trabajos son
// de las compañías Larry's del chofer (los carros de Por Pago y los buses de Por
// Hora). Con otro nombre, el chofer elige en «Trabajos por correo».
const DISPATCH_COMPANY_NAME = 'larrys'

/** Las compañías Larry's del chofer, si hay una sola de cada clase */
async function suggestedCompanies(userId: string): Promise<{ carPayCompanyId: string | null; busCompanyId: string | null }> {
  const [payCompanies, companies] = await Promise.all([
    prisma.payCompany.findMany({ where: { userId, archived: false, payType: 'fare_share' }, select: { id: true, name: true } }),
    prisma.company.findMany({ where: { userId, archived: false }, select: { id: true, name: true } }),
  ])
  const only = (rows: { id: string; name: string }[]) => {
    const named = rows.filter(row => plainName(row.name).startsWith(DISPATCH_COMPANY_NAME))
    return named.length === 1 ? named[0].id : null
  }
  return { carPayCompanyId: only(payCompanies), busCompanyId: only(companies) }
}

/** La dirección del usuario: se crea la primera vez que la pide */
export async function inboxOf(userId: string): Promise<DispatchInbox> {
  const found = await prisma.dispatchInbox.findUnique({ where: { userId } })
  if (found) return found
  const suggested = await suggestedCompanies(userId)
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      // «Comenzar solos a su hora» viene encendido
      return await prisma.dispatchInbox.create({ data: { userId, token: newToken(), ...suggested, autoStartSince: new Date() } })
    } catch (error) {
      if (!isUniqueError(error)) throw error
      // Otra pantalla la creó al mismo tiempo (o el token salió repetido)
      const again = await prisma.dispatchInbox.findUnique({ where: { userId } })
      if (again) return again
    }
  }
  throw new Error('No se pudo crear la dirección de Meditron')
}

export interface CompanyChoice {
  id: string
  name: string
}

/** Las compañías que se pueden elegir: Por Pago de % del viaje (carros) y Por Hora (buses) */
export async function companyChoices(userId: string): Promise<{ payCompanies: CompanyChoice[]; companies: CompanyChoice[] }> {
  const [payCompanies, companies] = await Promise.all([
    prisma.payCompany.findMany({ where: { userId, archived: false, payType: 'fare_share' }, select: { id: true, name: true }, orderBy: { createdAt: 'asc' } }),
    prisma.company.findMany({ where: { userId, archived: false }, select: { id: true, name: true }, orderBy: { createdAt: 'asc' } }),
  ])
  return { payCompanies, companies }
}

/**
 * Cambia a qué compañía van los carros y los buses (solo compañías del
 * usuario) y si los próximos empiezan solos a su hora (`autoStart`)
 */
export async function setInboxSettings(userId: string, body: Record<string, unknown>): Promise<Result<DispatchInbox>> {
  const inbox = await inboxOf(userId)
  const choices = await companyChoices(userId)
  const data: Prisma.DispatchInboxUncheckedUpdateInput = {}
  if (body.autoStart !== undefined) {
    if (typeof body.autoStart !== 'boolean') return { ok: false, error: 'Datos inválidos' }
    const wasOn = inbox.autoStartOffAt === null
    if (body.autoStart) {
      // Encendido: desde ahora (si ya estaba encendido, desde cuando lo estaba)
      data.autoStartOffAt = null
      data.autoStartSince = wasOn ? inbox.autoStartSince ?? new Date() : new Date()
    } else {
      // Apagado (si ya lo estaba, desde cuando lo estaba)
      data.autoStartOffAt = inbox.autoStartOffAt ?? new Date()
      data.autoStartSince = null
    }
  }
  if (body.carPayCompanyId !== undefined) {
    const id = body.carPayCompanyId
    if (id !== null && !choices.payCompanies.some(c => c.id === id)) return { ok: false, error: 'Elige una compañía de Por Pago que pague un % del viaje' }
    data.carPayCompanyId = id as string | null
  }
  if (body.busCompanyId !== undefined) {
    const id = body.busCompanyId
    if (id !== null && !choices.companies.some(c => c.id === id)) return { ok: false, error: 'Elige una compañía de Por Hora' }
    data.busCompanyId = id as string | null
  }
  const updated = await prisma.dispatchInbox.update({ where: { id: inbox.id }, data })
  if (body.carPayCompanyId === undefined && body.busCompanyId === undefined) return { ok: true, value: updated }
  // Los próximos sin compañía (y los que no eligió el chofer) siguen la nueva elección
  const pending = await prisma.upcomingJob.findMany({ where: { userId, status: 'upcoming', companyPicked: false } })
  for (const job of pending) {
    const target = await companyOfClass(userId, updated, job.vehicleClass as VehicleClass | null)
    if (target.payCompanyId !== job.payCompanyId || target.companyId !== job.companyId) {
      await prisma.upcomingJob.updateMany({ where: { id: job.id, status: 'upcoming', companyPicked: false }, data: target })
    }
  }
  return { ok: true, value: updated }
}

/** La compañía de un trabajo según su vehículo: carro → Por Pago, bus → Por Hora */
async function companyOfClass(userId: string, inbox: DispatchInbox, vehicleClass: VehicleClass | null): Promise<{ payCompanyId: string | null; companyId: string | null }> {
  if (vehicleClass === 'car' && inbox.carPayCompanyId) {
    const row = await prisma.payCompany.findFirst({ where: { id: inbox.carPayCompanyId, userId, archived: false, payType: 'fare_share' }, select: { id: true } })
    if (row) return { payCompanyId: row.id, companyId: null }
  }
  if (vehicleClass === 'bus' && inbox.busCompanyId) {
    const row = await prisma.company.findFirst({ where: { id: inbox.busCompanyId, userId, archived: false }, select: { id: true } })
    if (row) return { payCompanyId: null, companyId: row.id }
  }
  return { payCompanyId: null, companyId: null }
}

// ── Guardar lo que trae un correo ────────────────────────────────────────────

const DAY_MS = 24 * 3600 * 1000
/** Correos de trabajos de hace más de esto no se guardan */
const OLD_JOB_MS = 30 * DAY_MS

/** La recogida en Florida como instante */
function pickupAtOf(job: Pick<DispatchJob, 'date' | 'time'>): Date | null {
  if (!job.date || !job.time) return null
  const [y, mo, d] = job.date.split('-').map(Number)
  const [h, mi] = job.time.split(':').map(Number)
  return floridaWallTimeToUTC(y, mo, d, h, mi)
}

/** Las paradas como se guardan: [{ kind, place }] en el orden de la hoja */
function jsonStops(stops: readonly RouteStop[]): Prisma.InputJsonValue {
  return stops.map(({ kind, place }) => ({ kind, place }))
}

/** Lo del correo que se guarda (sin null: un correo sin el dato no borra el que ya había) */
function fieldsOf(job: DispatchJob, pickupAt: Date | null) {
  return {
    source: job.source,
    serviceType: job.serviceType,
    serviceCode: job.serviceCode,
    pickupAt,
    unit: job.unit,
    vehicleType: job.vehicleType,
    car: job.car,
    vehicleClass: job.vehicleClass,
    baseRate: job.baseRate,
    totalRate: job.totalRate,
    pax: job.pax,
    passenger: job.passenger,
    pickup: job.pickup,
    dropoff: job.dropoff,
    // [] (la hoja ya no trae paradas) sí borra las que había; null (sin la hoja) no
    stops: job.stops ? jsonStops(job.stops) : null,
    flight: job.flight,
    notes: job.notes,
    message: job.message,
    payment: job.payment,
  }
}

type JobFields = ReturnType<typeof fieldsOf>

/** Lo nuevo encima de lo que había (o, si el correo es más viejo, solo lo que faltaba) */
function mergeFields(current: UpcomingJob, next: JobFields, newer: boolean): Prisma.UpcomingJobUncheckedUpdateInput {
  const data: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(next) as [keyof JobFields, unknown][]) {
    if (value === null || value === undefined) continue
    const before = current[key as keyof UpcomingJob]
    if (newer || before === null) data[key] = value
  }
  return data as Prisma.UpcomingJobUncheckedUpdateInput
}

/** El trabajo de la app que ya tiene ese número en su compañía (lo anotó a mano) */
async function appJobWithNumber(userId: string, target: { payCompanyId: string | null; companyId: string | null }, jobNumber: string) {
  if (target.payCompanyId) {
    const row = await prisma.paymentEntry.findFirst({ where: { userId, companyId: target.payCompanyId, completed: true, jobNumber }, select: { id: true, startTime: true } })
    return row ? { paymentEntryId: row.id, timeEntryId: null, startedAt: row.startTime } : null
  }
  if (target.companyId) {
    const row = await prisma.timeEntry.findFirst({ where: { userId, companyId: target.companyId, jobNumber }, select: { id: true, startTime: true } })
    return row ? { paymentEntryId: null, timeEntryId: row.id, startedAt: row.startTime } : null
  }
  return null
}

export type SavedOutcome = 'job' | 'update' | 'cancel' | 'ignored'

export interface SavedJob {
  outcome: SavedOutcome
  /** El próximo como estaba justo antes de guardar este correo (null: no estaba) */
  before: UpcomingJob | null
}

/** Ese próximo, solo si nadie le cambió el estado, la hora o la cancelación desde que se leyó */
function asRead(job: UpcomingJob): Prisma.UpcomingJobWhereInput {
  return { id: job.id, status: job.status, pickupAt: job.pickupAt, cancelledAt: job.cancelledAt }
}

/** El sistema puede mandar un cambio junto con la cancelación: hasta aquí no es que te lo mandaron otra vez */
const CANCEL_MARGIN_MS = 10 * 60 * 1000

/**
 * ¿Una cancelación que ya no cuenta? El mismo correo puede llegar por dos
 * caminos (reenviado y del correo conectado) o leerse tarde: no cancela otra
 * vez si ya se leyó, ni si después te volvieron a mandar el trabajo
 */
async function isPastCancel(userId: string, current: UpcomingJob, receivedAt: Date): Promise<boolean> {
  if (current.receivedAt.getTime() - receivedAt.getTime() > CANCEL_MARGIN_MS) return true
  return (await prisma.dispatchMail.findFirst({ where: { userId, jobNumber: current.jobNumber, outcome: 'cancel', receivedAt }, select: { id: true } })) !== null
}

/** Cuándo cancelaron un trabajo que recién ahora se lee (su cancelación se leyó antes que él), o null */
async function cancelledAfter(userId: string, jobNumber: string, receivedAt: Date): Promise<Date | null> {
  const mail = await prisma.dispatchMail.findFirst({
    where: { userId, jobNumber, outcome: 'cancel', receivedAt: { gt: receivedAt } },
    orderBy: { receivedAt: 'desc' },
    select: { receivedAt: true },
  })
  return mail?.receivedAt ?? null
}

/**
 * Guarda el trabajo de un correo como próximo. Un correo que llega después
 * cambia los datos (MODIFIED) mientras no haya empezado; uno descartado vuelve
 * solo si lo despachan otra vez; el cancelado queda marcado.
 *
 * El mismo correo puede llegar por dos caminos a la vez (reenviado y del correo
 * conectado): el próximo se cambia solo si sigue como se leyó. El que llega
 * segundo lo lee otra vez, ya cambiado, y así de cada cosa avisa uno solo.
 */
export async function saveDispatchJob(userId: string, job: DispatchJob, receivedAt: Date): Promise<SavedJob> {
  const pickupAt = pickupAtOf(job)
  if (pickupAt && pickupAt.getTime() < Date.now() - OLD_JOB_MS) return { outcome: 'ignored', before: null }
  const inbox = await inboxOf(userId)
  const where = { userId_jobNumber: { userId, jobNumber: job.jobNumber } }
  const current = await prisma.upcomingJob.findUnique({ where })
  await prisma.dispatchInbox.updateMany({
    where: { id: inbox.id, OR: [{ lastMailAt: null }, { lastMailAt: { lt: receivedAt } }] },
    data: { lastMailAt: receivedAt },
  })

  if (job.kind === 'cancel') {
    if (!current || current.status !== 'upcoming' || await isPastCancel(userId, current, receivedAt)) return { outcome: 'ignored', before: current }
    const marked = await prisma.upcomingJob.updateMany({ where: asRead(current), data: { cancelledAt: receivedAt } })
    return marked.count > 0 ? { outcome: 'cancel', before: current } : saveDispatchJob(userId, job, receivedAt)
  }

  const fields = fieldsOf(job, pickupAt)
  if (!current) {
    const target = await companyOfClass(userId, inbox, job.vehicleClass)
    // Ya lo anotaste en la app: no sale en Próximos
    const done = await appJobWithNumber(userId, target, job.jobNumber)
    try {
      await prisma.upcomingJob.create({
        data: {
          ...fields,
          stops: fields.stops ?? Prisma.DbNull,
          jobNumber: job.jobNumber,
          userId,
          ...target,
          status: done ? 'started' : 'upcoming',
          ...(done ?? {}),
          modifiedAt: job.modified ? receivedAt : null,
          cancelledAt: await cancelledAfter(userId, job.jobNumber, receivedAt),
          receivedAt,
        },
      })
    } catch (error) {
      // Otro correo del mismo trabajo se guardó al mismo tiempo: se suma a ese
      if (isUniqueError(error)) return saveDispatchJob(userId, job, receivedAt)
      throw error
    }
    return { outcome: 'job', before: null }
  }

  if (current.status === 'started') return { outcome: 'ignored', before: current }
  const newer = receivedAt.getTime() >= current.receivedAt.getTime()
  const data = mergeFields(current, fields, newer)
  if (current.status === 'dismissed') {
    // Lo descartaste: vuelve solo si te lo despachan otra vez
    if (job.kind !== 'dispatch' || !current.dismissedAt || receivedAt <= current.dismissedAt) return { outcome: 'ignored', before: current }
    data.status = 'upcoming'
    data.dismissedAt = null
  }
  if (newer) {
    data.receivedAt = receivedAt
    if (job.modified) data.modifiedAt = receivedAt
    // Despachado otra vez después de cancelarlo
    if (job.kind === 'dispatch' && current.cancelledAt && receivedAt > current.cancelledAt) data.cancelledAt = null
  }
  if (!current.companyPicked) {
    const vehicleClass = (newer ? job.vehicleClass ?? current.vehicleClass : current.vehicleClass ?? job.vehicleClass) as VehicleClass | null
    Object.assign(data, await companyOfClass(userId, inbox, vehicleClass))
  }
  if (Object.keys(data).length > 0) {
    const changed = await prisma.upcomingJob.updateMany({ where: asRead(current), data: data as Prisma.UpcomingJobUncheckedUpdateManyInput })
    if (changed.count === 0) return saveDispatchJob(userId, job, receivedAt)
  }
  return { outcome: 'update', before: current }
}

// ── Próximos ─────────────────────────────────────────────────────────────────

/** Siguen saliendo hasta 12 horas después de la recogida (por si no le diste Comenzar) */
const SHOW_AFTER_PICKUP_MS = 12 * 3600 * 1000

/** ¿Su recogida pasó hace tanto que ya no sale en Próximos? */
export function isLongPast(pickupAt: Date | null, now: number): boolean {
  return pickupAt !== null && pickupAt.getTime() < now - SHOW_AFTER_PICKUP_MS
}

export interface UpcomingEstimate {
  /** Lo que te toca del Flat Rate (Por Pago) o la hora del vehículo (Por Hora) */
  amount: number
  per: 'job' | 'hour'
}

export interface UpcomingJobView {
  id: string
  source: string
  sourceName: string
  jobNumber: string
  serviceType: string | null
  serviceCode: string | null
  pickupAt: string | null
  /** La recogida en Florida: YYYY-MM-DD y HH:MM */
  date: string | null
  time: string | null
  unit: string | null
  vehicle: string | null
  car: string | null
  vehicleClass: VehicleClass | null
  baseRate: number | null
  totalRate: number | null
  estimate: UpcomingEstimate | null
  pax: number | null
  passenger: string | null
  pickup: string | null
  dropoff: string | null
  /** Paradas extra (ST) y esperas (WT) entre la recogida y el destino, en orden */
  stops: RouteStop[]
  flight: string | null
  notes: string | null
  message: string | null
  payment: string | null
  /** false: el cliente ya pagó ("Do not collect"); true: en efectivo; null: no se sabe */
  collect: boolean | null
  modifiedAt: string | null
  cancelledAt: string | null
  receivedAt: string
  status: string
  /**
   * Los viajes con este cliente (por el nombre del pasajero o por la misma
   * casa) en la compañía del próximo, contando este: las estrellas de la
   * tarjeta. 0 si es el primero, o si todavía no tiene compañía (ver repeat-clients)
   */
  clientTrips: number
  /** En cuántos de los de antes te dio propina y cuánto en total (0 si nunca): la marca verde */
  clientTips: number
  clientTipTotal: number
  /** El rating del pasajero: lo que le dieron los choferes de Larry's, con su nombre (ver passenger-rating-store) */
  passengerRating: PassengerRatingView
}

function floridaKeys(at: Date | null): { date: string | null; time: string | null } {
  if (!at) return { date: null, time: null }
  const f = getFloridaDateComponents(at)
  return { date: getFloridaDateString(at), time: `${String(f.hour % 24).padStart(2, '0')}:${String(f.minute).padStart(2, '0')}` }
}

/** El vehículo del trabajo de Por Hora: el de la lista (cambia la hora que pagan) o el del correo */
export function hourlyVehicleOf(job: Pick<UpcomingJob, 'vehicleType' | 'unit' | 'car'>): string | null {
  for (const text of [job.vehicleType, job.unit, job.car]) {
    const known = vehicleFromReport(text)
    if (known === 'sprinter' || known === 'mini-bus' || known === 'motorcoach') return known
  }
  return vehicleTypeLabel(job.vehicleType) ?? job.unit
}

/** El vehículo del trabajo de Por Pago: la Suburban de la lista o el tipo del correo */
export function carVehicleOf(job: Pick<UpcomingJob, 'vehicleType' | 'unit' | 'car'>): string | null {
  if ([job.car, job.unit, job.vehicleType].some(text => text && /\b(?:suburban|subu|suv)\b/i.test(text))) return 'suburban'
  return vehicleTypeLabel(job.vehicleType)?.slice(0, 30) ?? null
}

function viewOf(row: UpcomingJob, estimate: UpcomingEstimate | null, repeat?: RepeatSummary, rating?: PassengerRatingView): UpcomingJobView {
  return {
    id: row.id,
    source: row.source,
    sourceName: sourceName(row.source),
    jobNumber: row.jobNumber,
    serviceType: row.serviceType,
    serviceCode: row.serviceCode,
    pickupAt: row.pickupAt?.toISOString() ?? null,
    ...floridaKeys(row.pickupAt),
    unit: row.unit,
    vehicle: vehicleTypeLabel(row.vehicleType),
    car: row.car,
    vehicleClass: row.vehicleClass === 'car' || row.vehicleClass === 'bus' ? row.vehicleClass : null,
    baseRate: row.baseRate,
    totalRate: row.totalRate,
    estimate,
    pax: row.pax,
    passenger: row.passenger,
    pickup: row.pickup,
    dropoff: row.dropoff,
    stops: routeStopsOf(row.stops),
    flight: row.flight,
    notes: row.notes,
    message: row.message,
    payment: row.payment,
    collect: collectOf(row.notes, row.payment),
    modifiedAt: row.modifiedAt?.toISOString() ?? null,
    cancelledAt: row.cancelledAt?.toISOString() ?? null,
    receivedAt: row.receivedAt.toISOString(),
    status: row.status,
    clientTrips: repeat?.trips ?? 0,
    clientTips: repeat?.tips ?? 0,
    clientTipTotal: repeat?.tipTotal ?? 0,
    passengerRating: rating ?? NO_RATINGS,
  }
}

const upcomingWhere = (userId: string): Prisma.UpcomingJobWhereInput => ({
  userId,
  status: 'upcoming',
  OR: [{ pickupAt: null }, { pickupAt: { gte: new Date(Date.now() - SHOW_AFTER_PICKUP_MS) } }],
})

/** Cuántos trabajos tiene en Próximos, de todas sus compañías (sin los cancelados) */
export function upcomingCount(userId: string): Promise<number> {
  return prisma.upcomingJob.count({ where: { ...upcomingWhere(userId), cancelledAt: null } })
}

export type DispatchMode = 'payment' | 'hourly'

/**
 * Si el chofer ya pidió su dirección de Meditron y, si no, si esta compañía es
 * la que recibiría sus trabajos (para invitarlo a configurarla solo ahí).
 */
/**
 * `autoStartSince`: desde cuándo sus próximos empiezan solos a su hora (viene
 * encendido; null: lo apagó y los comienza él; ver dispatch-autostart)
 */
export async function dispatchStateFor(userId: string, mode: DispatchMode, companyId: string): Promise<{ enabled: boolean; suggested: boolean; autoStartSince: string | null }> {
  const inbox = await prisma.dispatchInbox.findUnique({ where: { userId }, select: { id: true, autoStartSince: true, autoStartOffAt: true } })
  if (inbox) return { enabled: true, suggested: false, autoStartSince: (await autoStartSinceOf(inbox))?.toISOString() ?? null }
  const suggested = await suggestedCompanies(userId)
  return { enabled: false, suggested: (mode === 'payment' ? suggested.carPayCompanyId : suggested.busCompanyId) === companyId, autoStartSince: null }
}

/**
 * «Comenzar solos a su hora» viene encendido: desde cuándo lo está (null: el
 * chofer lo apagó). Si todavía no se anotó, desde ahora: así los que ya
 * pasaron no empiezan de golpe (solo los de los últimos 15 minutos)
 */
export async function autoStartSinceOf(inbox: Pick<DispatchInbox, 'id' | 'autoStartSince' | 'autoStartOffAt'>): Promise<Date | null> {
  if (inbox.autoStartOffAt) return null
  if (inbox.autoStartSince) return inbox.autoStartSince
  const now = new Date()
  const noted = await prisma.dispatchInbox.updateMany({ where: { id: inbox.id, autoStartSince: null, autoStartOffAt: null }, data: { autoStartSince: now } })
  if (noted.count > 0) return now
  // Otra pantalla (o la revisión) lo anotó al mismo tiempo, o justo lo apagaron
  const again = await prisma.dispatchInbox.findUnique({ where: { id: inbox.id }, select: { autoStartSince: true, autoStartOffAt: true } })
  return again && !again.autoStartOffAt ? again.autoStartSince : null
}

/** Tiene un turno de Por Hora en curso (no se puede comenzar otro hasta terminarlo) */
export async function hasRunningShift(userId: string): Promise<boolean> {
  return (await prisma.timeEntry.findFirst({ where: { userId, endTime: null }, select: { id: true } })) !== null
}

/**
 * Los próximos de una compañía (solo los suyos) y los que llegaron sin
 * compañía, para que el chofer diga de cuál son.
 */
/** Los próximos que se ven de una compañía (solo los suyos), el más cercano primero */
export function companyUpcoming(userId: string, mode: DispatchMode, companyId: string): Promise<UpcomingJob[]> {
  const companyWhere: Prisma.UpcomingJobWhereInput = mode === 'payment' ? { payCompanyId: companyId } : { companyId }
  return prisma.upcomingJob.findMany({ where: { ...upcomingWhere(userId), ...companyWhere }, orderBy: [{ pickupAt: 'asc' }, { createdAt: 'asc' }], take: 50 })
}

/** `canTake`: esta compañía puede recibir trabajos por correo (Redcoach no) */
export async function listUpcoming(userId: string, mode: DispatchMode, companyId: string): Promise<{ jobs: UpcomingJobView[]; unassigned: UpcomingJobView[]; canTake: boolean }> {
  // Los que llegaron sin compañía solo se ofrecen en una que los puede recibir (Redcoach no)
  const canTake = await canTakeDispatch(userId, mode, companyId)
  const [rows, loose] = await Promise.all([
    companyUpcoming(userId, mode, companyId),
    canTake
      ? prisma.upcomingJob.findMany({ where: { ...upcomingWhere(userId), payCompanyId: null, companyId: null, AND: [classFits(mode)] }, orderBy: [{ pickupAt: 'asc' }, { createdAt: 'asc' }], take: 20 })
      : Promise.resolve([]),
  ])
  // Los que no tienen compañía no llevan estrellas: no se cuentan en una compañía que no es la suya
  const [estimate, repeats, ratings] = await Promise.all([
    estimator(userId, mode, companyId),
    upcomingRepeats(userId, mode, companyId, rows),
    upcomingRatings(userId, [...rows, ...loose]),
  ])
  return {
    jobs: rows.map(row => viewOf(row, estimate(row), repeats.get(row.id), ratings[row.id])),
    unassigned: loose.map(row => viewOf(row, null, undefined, ratings[row.id])),
    canTake,
  }
}

/** El rating de sus pasajeros; si falla, Próximos sale igual (sin el rating) */
async function upcomingRatings(userId: string, rows: UpcomingJob[]): Promise<Record<string, PassengerRatingView>> {
  if (rows.length === 0) return {}
  try {
    return await passengerRatings(userId, 'upcoming', rows.map(row => row.id))
  } catch (error) {
    console.error('Error loading upcoming passenger ratings:', error)
    return {}
  }
}

async function canTakeDispatch(userId: string, mode: DispatchMode, companyId: string): Promise<boolean> {
  const choices = await companyChoices(userId)
  return (mode === 'payment' ? choices.payCompanies : choices.companies).some(c => c.id === companyId)
}

/** Carros en Por Pago y buses en Por Hora (como se reparten); los que no se sabe, en las dos */
function classFits(mode: DispatchMode): Prisma.UpcomingJobWhereInput {
  return { OR: [{ vehicleClass: null }, { vehicleClass: { not: mode === 'payment' ? 'bus' : 'car' } }] }
}

type FareSettings = NonNullable<ReturnType<typeof fareSettingsOf>>

/** El % del Flat Rate que te toca (Por Pago) */
function fareEstimate(row: UpcomingJob, settings: FareSettings): UpcomingEstimate | null {
  if (!row.baseRate) return null
  const fare = fareRowData({ charges: [{ label: 'Flat Rate', amount: row.baseRate }], byDriver: false, passenger: null, requirements: null, serviceType: null, account: null, billing: null, collect: null }, settings)
  return fare.expectedPay > 0 ? { amount: fare.expectedPay, per: 'job' } : null
}

/** La hora del vehículo ese día (Por Hora) */
function hourlyEstimate(row: UpcomingJob, company: Company): UpcomingEstimate | null {
  const dateKey = floridaKeys(row.pickupAt).date ?? getFloridaDateString()
  const rate = rateFor(company, dateKey, hourlyVehicleOf(row))
  return rate > 0 ? { amount: rate, per: 'hour' } : null
}

/** Lo que te tocaría: el % del Flat Rate (Por Pago) o la hora del vehículo (Por Hora) */
async function estimator(userId: string, mode: DispatchMode, companyId: string): Promise<(row: UpcomingJob) => UpcomingEstimate | null> {
  if (mode === 'payment') {
    const company = await prisma.payCompany.findFirst({ where: { id: companyId, userId } })
    const settings = company ? fareSettingsOf(company) : null
    if (!settings) return () => null
    return row => fareEstimate(row, settings)
  }
  const company = (await getUserCompanies(userId)).find(c => c.id === companyId) ?? null
  if (!company) return () => null
  return row => hourlyEstimate(row, company)
}

/**
 * Si el próximo es de un cliente que ya llevaste en su compañía (solo la suya):
 * las mismas estrellas (sus viajes contando este) y propinas que su tarjeta en
 * Próximos. null si no, o si algo falla (el aviso sale igual)
 */
async function alertRepeatOf(userId: string, mode: DispatchMode, companyId: string, row: UpcomingJob): Promise<RepeatSummary | null> {
  try {
    const rows = await companyUpcoming(userId, mode, companyId)
    const all = rows.some(other => other.id === row.id) ? rows : [...rows, row]
    return (await upcomingRepeats(userId, mode, companyId, all)).get(row.id) ?? null
  } catch (error) {
    console.error('Error counting repeat client for alert:', error)
    return null
  }
}

/**
 * Para el aviso de un próximo (src/lib/job-alerts.ts): el nombre de su compañía
 * (solo la suya), lo que te tocaría, como en la tarjeta de Próximos, y, con
 * `withRepeat`, si es de un cliente que ya llevaste. Solo lee: se llama al leer
 * el buzón, sin nadie mirando la app.
 */
export async function alertDetailsOf(userId: string, row: UpcomingJob, withRepeat = false): Promise<{ company: string | null; estimate: UpcomingEstimate | null; repeat: RepeatSummary | null }> {
  if (row.payCompanyId) {
    const company = await prisma.payCompany.findFirst({ where: { id: row.payCompanyId, userId } })
    if (!company) return { company: null, estimate: null, repeat: null }
    const settings = fareSettingsOf(company)
    const repeat = withRepeat ? await alertRepeatOf(userId, 'payment', company.id, row) : null
    return { company: company.name, estimate: settings ? fareEstimate(row, settings) : null, repeat }
  }
  if (row.companyId) {
    const company = (await loadCompanies(userId)).find(c => c.id === row.companyId) ?? null
    const repeat = company && withRepeat ? await alertRepeatOf(userId, 'hourly', company.id, row) : null
    return { company: company?.name ?? null, estimate: company ? hourlyEstimate(row, company) : null, repeat }
  }
  // Sin compañía todavía: no se compara con los viajes de ninguna
  return { company: null, estimate: null, repeat: null }
}

// ── Comenzar, descartar y elegir la compañía ─────────────────────────────────

export interface StartedJob {
  mode: DispatchMode
  companyId: string
  /** El trabajo de la app: PaymentEntry (Por Pago) o TimeEntry (Por Hora) */
  entryId: string
  startTime: string
  /** Ya lo tenías en la app con ese número: no se creó otro */
  existing: boolean
}

/** Los datos de un trabajo de Por Pago que salen del correo */
function fareDetailsOf(row: UpcomingJob) {
  return {
    charges: row.baseRate ? [{ label: 'Flat Rate', amount: row.baseRate }] : [],
    byDriver: false,
    passenger: row.passenger,
    requirements: row.notes?.slice(0, 500) ?? null,
    serviceType: row.serviceType,
    account: null,
    billing: billingOf(row.payment),
    collect: collectOf(row.notes, row.payment),
  }
}

/** "En curso": empieza ahora y la salida queda para cuando lo termines (1 hora de propuesta) */
const PROPOSED_MINUTES = 60

async function startPayment(userId: string, row: UpcomingJob, now: Date): Promise<Result<StartedJob>> {
  const company = row.payCompanyId ? await fareCompanyOf(userId, row.payCompanyId) : null
  if (!company) return { ok: false, error: 'La compañía de este trabajo ya no existe o no paga un % del viaje. Elige otra.' }
  const taken = await jobNumberTaken(userId, company.row.id, row.jobNumber)
  if (taken) {
    const entry = await prisma.paymentEntry.findFirst({ where: { id: taken, userId }, select: { startTime: true } })
    return { ok: true, value: { mode: 'payment', companyId: company.row.id, entryId: taken, startTime: (entry?.startTime ?? now).toISOString(), existing: true } }
  }
  const date = getFloridaDateString(now)
  const start = floridaKeys(now).time as string
  const saved = await saveFareJob(userId, company, {
    existingId: null,
    date,
    start,
    end: addMinutesToTime(start, PROPOSED_MINUTES),
    jobNumber: row.jobNumber.slice(0, 30),
    vehicle: carVehicleOf(row),
    pickup: row.pickup,
    dropoff: row.dropoff,
    details: fareDetailsOf(row),
  })
  if (!saved.ok) return saved
  return { ok: true, value: { mode: 'payment', companyId: company.row.id, entryId: saved.value.id, startTime: saved.value.startTime, existing: false } }
}

const timerOffError = (company: Company) => `${company.name} no usa cronómetro. Actívalo en su configuración o anota el trabajo a mano.`

async function startHourly(userId: string, row: UpcomingJob, now: Date): Promise<Result<StartedJob>> {
  const company = row.companyId ? (await getUserCompanies(userId)).find(c => c.id === row.companyId && !c.archived) ?? null : null
  if (!company) return { ok: false, error: 'La compañía de este trabajo ya no existe. Elige otra.' }
  const existing = await prisma.timeEntry.findFirst({ where: { userId, companyId: company.id, jobNumber: row.jobNumber }, select: { id: true, startTime: true } })
  if (existing) return { ok: true, value: { mode: 'hourly', companyId: company.id, entryId: existing.id, startTime: existing.startTime.toISOString(), existing: true } }
  if (!company.timerEnabled) return { ok: false, error: timerOffError(company) }
  if (await hasRunningShift(userId)) return { ok: false, error: 'Ya tienes un turno en curso. Termínalo antes de comenzar este.', status: 409 }
  const week = await getOrCreateWeek(now, userId)
  const f = getFloridaDateComponents(now)
  const entry = await prisma.timeEntry.create({
    data: {
      startTime: now,
      date: new Date(Date.UTC(f.year, f.month - 1, f.day)),
      weekId: week.id,
      userId,
      companyId: company.id,
      jobNumber: row.jobNumber.slice(0, 50),
      vehicle: hourlyVehicleOf(row)?.slice(0, 50) ?? null,
      serviceType: row.serviceType && /hourly|as directed/i.test(row.serviceType) ? 'hourly' : 'point-to-point',
      tripFrom: row.pickup?.slice(0, 200) ?? null,
      tripTo: row.dropoff?.slice(0, 200) ?? null,
    },
  })
  return { ok: true, value: { mode: 'hourly', companyId: company.id, entryId: entry.id, startTime: entry.startTime.toISOString(), existing: false } }
}

/**
 * Comenzar: nace el trabajo de la app en su compañía, empezando ahora. Si ya
 * lo tenías con ese número, se queda ese. El próximo se marca primero (dos
 * toques seguidos no crean dos trabajos) y vuelve si algo falla.
 */
export async function startUpcoming(userId: string, id: string, now: Date): Promise<Result<StartedJob>> {
  const row = await prisma.upcomingJob.findFirst({ where: { id, userId } })
  if (!row) return { ok: false, error: 'Ese trabajo ya no está', status: 404 }
  if (row.status !== 'upcoming') return { ok: false, error: row.status === 'started' ? 'Ese trabajo ya empezó' : 'Descartaste ese trabajo', status: 409 }
  if (row.cancelledAt) return { ok: false, error: 'La compañía canceló este trabajo. Si sí lo vas a hacer, espera el correo nuevo o anótalo a mano.' }
  if (!row.payCompanyId && !row.companyId) return { ok: false, error: 'Primero elige de qué compañía es' }
  const claimed = await prisma.upcomingJob.updateMany({ where: { id, userId, status: 'upcoming' }, data: { status: 'started', startedAt: now } })
  if (claimed.count === 0) return { ok: false, error: 'Ese trabajo ya empezó', status: 409 }
  let result: Result<StartedJob>
  try {
    result = row.payCompanyId ? await startPayment(userId, row, now) : await startHourly(userId, row, now)
  } catch (error) {
    result = { ok: false, error: 'No se pudo comenzar el trabajo' }
    console.error('Error starting upcoming job:', error)
  }
  if (!result.ok) {
    await prisma.upcomingJob.updateMany({ where: { id, userId, status: 'started' }, data: { status: 'upcoming', startedAt: null } })
    return result
  }
  await prisma.upcomingJob.update({
    where: { id },
    data: result.value.mode === 'payment' ? { paymentEntryId: result.value.entryId } : { timeEntryId: result.value.entryId },
  })
  return result
}

// ── Paradas del trabajo de la app ────────────────────────────────────────────
// Se leen en trip-stops-store.ts, del próximo unido al trabajo (al darle
// Comenzar, solo o a mano, o porque ya estaba anotado con ese número). Se van
// cuando se borra el próximo, 45 días después de la recogida.

/**
 * Un trabajo de Por Pago pasó a Por Hora (o se juntó con el que ya estaba
 * ahí): su próximo queda con el registro de Por Hora y su compañía, así las
 * paradas siguen con el viaje. Si no vino de un correo, no hace nada.
 */
export async function moveUpcomingToHourly(userId: string, paymentEntryId: string, timeEntryId: string, companyId: string): Promise<void> {
  try {
    await prisma.upcomingJob.updateMany({
      where: { userId, paymentEntryId },
      data: { paymentEntryId: null, payCompanyId: null, timeEntryId, companyId },
    })
  } catch (error) {
    if (!isMissingTable(error)) throw error
  }
}

/** Descartar (no lo vas a hacer) o volver a mostrarlo */
export async function setDismissed(userId: string, id: string, dismissed: boolean): Promise<boolean> {
  const changed = await prisma.upcomingJob.updateMany({
    where: { id, userId, status: dismissed ? 'upcoming' : 'dismissed' },
    data: dismissed ? { status: 'dismissed', dismissedAt: new Date() } : { status: 'upcoming', dismissedAt: null },
  })
  return changed.count > 0
}

/** El chofer dice de qué compañía es (una de Por Pago de % del viaje o una de Por Hora) */
export async function assignUpcoming(userId: string, id: string, mode: unknown, companyId: unknown): Promise<Result<UpcomingJobView>> {
  if ((mode !== 'payment' && mode !== 'hourly') || typeof companyId !== 'string') return { ok: false, error: 'Elige la compañía' }
  if (!await canTakeDispatch(userId, mode, companyId)) return { ok: false, error: 'Compañía no encontrada' }
  const job = await prisma.upcomingJob.findFirst({ where: { id, userId, status: 'upcoming' }, select: { vehicleClass: true, payCompanyId: true, companyId: true } })
  if (!job) return { ok: false, error: 'Ese trabajo ya no está', status: 404 }
  // Uno que ya tiene compañía no se cambia de compañía (ni desde una pantalla vieja)
  if (job.payCompanyId || job.companyId) return { ok: false, error: 'Ese trabajo ya tiene compañía', status: 409 }
  if (job.vehicleClass === (mode === 'payment' ? 'bus' : 'car')) return { ok: false, error: mode === 'payment' ? 'Los buses van en Por Hora' : 'Los carros van en Por Pago' }
  const changed = await prisma.upcomingJob.updateMany({
    where: { id, userId, status: 'upcoming', payCompanyId: null, companyId: null },
    data: mode === 'payment'
      ? { payCompanyId: companyId, companyId: null, companyPicked: true }
      : { payCompanyId: null, companyId, companyPicked: true },
  })
  if (changed.count === 0) return { ok: false, error: 'Ese trabajo ya tiene compañía', status: 409 }
  const row = await prisma.upcomingJob.findFirstOrThrow({ where: { id, userId } })
  return { ok: true, value: viewOf(row, null) }
}

/** Limpieza: los próximos de hace más de 45 días ya no sirven */
export async function cleanOldUpcoming(): Promise<void> {
  await prisma.upcomingJob.deleteMany({ where: { OR: [{ pickupAt: { lt: new Date(Date.now() - 45 * DAY_MS) } }, { pickupAt: null, createdAt: { lt: new Date(Date.now() - 45 * DAY_MS) } }] } })
}
