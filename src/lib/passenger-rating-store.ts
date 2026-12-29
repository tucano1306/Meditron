// Servidor del rating del pasajero (ver passenger-rating.ts).
//
// Quién ve qué:
//   - Trabajos de Larry's: ves los ratings que los choferes de Larry's le dieron
//     a ese pasajero en SUS trabajos de Larry's, con el nombre de cada chofer.
//     Un trabajo es de Larry's si es de la compañía a la que van tus trabajos
//     por correo (en «Trabajos por correo»), o de una compañía tuya que se llama
//     Larry's…; los próximos siempre (todos vienen de los correos de Larry's). Es
//     chofer de Larry's quien ya recibió en Meditron un correo de trabajo de LPC
//     o Dignitary (los dos despachan con la cuenta de Larry's).
//   - Trabajos de otra compañía, o si todavía no te llegó ningún correo: solo
//     tus ratings de esa misma compañía. Nada pasa de una compañía a otra.
// El pasajero se reconoce por su nombre y apellido enteros, en cualquier orden.
// En la tabla va una clave sacada del nombre, no el nombre escrito. Los otros
// choferes ven el nivel, el nombre que el chofer eligió y la fecha: nunca
// teléfonos, direcciones ni otros datos del viaje. Solo servidor.

import { createHash } from 'node:crypto'
import type { PassengerRating } from '@prisma/client'
import { prisma } from './prisma'
import { isMissingTable } from './dispatch-schema'
import { fullNameKey } from './repeat-clients'
import { plainName } from './vehicle-presets'
import { withRatingTables } from './rating-schema'
import {
  cleanDriverName, NO_RATINGS,
  type DriverRating, type PassengerRatingView, type RatingEntryKind, type RatingLevel,
} from './passenger-rating'

type Result<T> = { ok: true; value: T } | { ok: false; error: string; status?: number; needName?: boolean }

/** La clave del pasajero: solo con nombre y apellido; null si no los tiene */
export function passengerKeyOf(name: string | null | undefined): string | null {
  const key = fullNameKey(name)
  return key ? createHash('sha256').update(`meditron-passenger:${key}`).digest('hex') : null
}

interface PaymentNames {
  client: string | null
  fare: { passenger: string | null } | null
  company: { payType: string } | null
}

/**
 * El pasajero de un trabajo de Por Pago, el de su fila «Pasajero» o «Cliente»:
 * en las compañías de % del viaje el de la tarifa; sin compañía, el cliente. En
 * las demás compañías el trabajo no tiene pasajero (lo de «cliente» es otra cosa)
 */
function paymentPassenger(row: PaymentNames): string | null {
  if (!row.company) return row.client?.trim() || null
  return row.company.payType === 'fare_share' ? row.fare?.passenger?.trim() || null : null
}

const PAYMENT_NAMES = { client: true, fare: { select: { passenger: true } }, company: { select: { payType: true } } } as const

// ── Larry's ──────────────────────────────────────────────────────────────────

const LARRYS_NAME = 'larrys'

/** Si el chofer es de Larry's y cuáles de sus compañías son de Larry's */
interface Larrys {
  member: boolean
  payment: ReadonlySet<string>
  hourly: ReadonlySet<string>
}

const NOT_LARRYS: Larrys = { member: false, payment: new Set(), hourly: new Set() }

async function inboxesOf(userIds: string[]) {
  try {
    return await prisma.dispatchInbox.findMany({
      where: { userId: { in: userIds } },
      select: { userId: true, carPayCompanyId: true, busCompanyId: true, lastMailAt: true },
    })
  } catch (error) {
    // Sin las tablas de los trabajos por correo, nadie recibió un correo de Larry's
    if (isMissingTable(error)) return []
    throw error
  }
}

async function larrysOf(userIds: string[]): Promise<Map<string, Larrys>> {
  const ids = [...new Set(userIds)]
  const [inboxes, payCompanies, companies] = await Promise.all([
    inboxesOf(ids),
    prisma.payCompany.findMany({ where: { userId: { in: ids } }, select: { id: true, userId: true, name: true } }),
    prisma.company.findMany({ where: { userId: { in: ids } }, select: { id: true, userId: true, name: true } }),
  ])
  const named = (rows: { id: string; userId: string; name: string }[], userId: string) =>
    rows.filter(row => row.userId === userId && plainName(row.name).startsWith(LARRYS_NAME)).map(row => row.id)
  const result = new Map<string, Larrys>()
  for (const userId of ids) {
    const inbox = inboxes.find(row => row.userId === userId)
    result.set(userId, {
      member: Boolean(inbox?.lastMailAt),
      payment: new Set([...(inbox?.carPayCompanyId ? [inbox.carPayCompanyId] : []), ...named(payCompanies, userId)]),
      hourly: new Set([...(inbox?.busCompanyId ? [inbox.busCompanyId] : []), ...named(companies, userId)]),
    })
  }
  return result
}

const isLarrys = (larrys: Larrys, kind: RatingEntryKind, companyId: string | null) =>
  companyId !== null && (kind === 'payment' ? larrys.payment : larrys.hourly).has(companyId)

// ── Los trabajos de los que se busca el pasajero ─────────────────────────────

export type LookupKind = RatingEntryKind | 'upcoming'

/** Hasta cuántos trabajos por pedido */
export const MAX_LOOKUP = 100

interface Target {
  kind: LookupKind
  id: string
  /** Por Pago o Por Hora (un próximo de carro va a Por Pago) */
  entryKind: RatingEntryKind
  companyId: string | null
  key: string | null
  /** Los trabajos de la app que son este mismo viaje: su rating no cuenta entre los de los choferes */
  same: { kind: RatingEntryKind; id: string }[]
  /** Terminado: se puede calificar */
  closed: boolean
}

async function hourlyPassengers(userId: string, ids: string[]): Promise<Map<string, string | null>> {
  if (ids.length === 0) return new Map()
  try {
    const rows = await prisma.upcomingJob.findMany({ where: { userId, timeEntryId: { in: ids } }, select: { timeEntryId: true, passenger: true } })
    return new Map(rows.map(row => [row.timeEntryId as string, row.passenger]))
  } catch (error) {
    if (isMissingTable(error)) return new Map()
    throw error
  }
}

/** Tus trabajos (o próximos) con esos ids; los que no son tuyos no salen */
async function targetsOf(userId: string, kind: LookupKind, ids: string[]): Promise<Target[]> {
  const unique = [...new Set(ids)].slice(0, MAX_LOOKUP)
  if (unique.length === 0) return []
  if (kind === 'payment') {
    const rows = await prisma.paymentEntry.findMany({
      where: { userId, id: { in: unique } },
      select: { id: true, companyId: true, closedAt: true, ...PAYMENT_NAMES },
    })
    return rows.map(row => ({
      kind, id: row.id, entryKind: 'payment', companyId: row.companyId, key: passengerKeyOf(paymentPassenger(row)),
      same: [{ kind: 'payment', id: row.id }], closed: row.closedAt !== null,
    }))
  }
  if (kind === 'hourly') {
    const rows = await prisma.timeEntry.findMany({ where: { userId, id: { in: unique } }, select: { id: true, companyId: true, endTime: true } })
    const names = await hourlyPassengers(userId, rows.map(row => row.id))
    return rows.map(row => ({
      kind, id: row.id, entryKind: 'hourly', companyId: row.companyId, key: passengerKeyOf(names.get(row.id)),
      same: [{ kind: 'hourly', id: row.id }], closed: row.endTime !== null,
    }))
  }
  let rows: { id: string; passenger: string | null; payCompanyId: string | null; companyId: string | null; paymentEntryId: string | null; timeEntryId: string | null }[]
  try {
    rows = await prisma.upcomingJob.findMany({
      where: { userId, id: { in: unique } },
      select: { id: true, passenger: true, payCompanyId: true, companyId: true, paymentEntryId: true, timeEntryId: true },
    })
  } catch (error) {
    if (isMissingTable(error)) return []
    throw error
  }
  return rows.map(row => ({
    kind, id: row.id,
    entryKind: row.companyId && !row.payCompanyId ? 'hourly' : 'payment',
    companyId: row.payCompanyId ?? row.companyId,
    key: passengerKeyOf(row.passenger),
    same: [
      ...(row.paymentEntryId ? [{ kind: 'payment' as const, id: row.paymentEntryId }] : []),
      ...(row.timeEntryId ? [{ kind: 'hourly' as const, id: row.timeEntryId }] : []),
    ],
    closed: false,
  }))
}

// ── Los ratings que se ven ───────────────────────────────────────────────────

/** Con más de estos ratings de un mismo grupo de pasajeros, se ven los más nuevos */
const MAX_RATINGS = 2000

interface Checked {
  rating: PassengerRating
  companyId: string | null
}

/**
 * Los ratings de esos pasajeros cuyo trabajo sigue ahí, es del chofer que lo
 * dio y sigue siendo de ese pasajero. Los de un trabajo que ya no está se
 * borran, y si cambiaron el nombre del pasajero, el rating pasa al nombre nuevo.
 */
async function checkedRatings(keys: string[]): Promise<Checked[]> {
  if (keys.length === 0) return []
  const ratings = await prisma.passengerRating.findMany({
    where: { passengerKey: { in: keys } },
    orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
    take: MAX_RATINGS,
  })
  const ids = (kind: RatingEntryKind) => ratings.filter(rating => rating.entryKind === kind).map(rating => rating.entryId)
  const [payments, hours] = await Promise.all([
    prisma.paymentEntry.findMany({
      where: { id: { in: ids('payment') } },
      select: { id: true, userId: true, companyId: true, ...PAYMENT_NAMES },
    }),
    prisma.timeEntry.findMany({ where: { id: { in: ids('hourly') } }, select: { id: true, userId: true, companyId: true } }),
  ])
  const paymentOf = new Map(payments.map(row => [row.id, row]))
  const hourOf = new Map(hours.map(row => [row.id, row]))
  const checked: Checked[] = []
  const gone: string[] = []
  const renamed: { id: string; key: string }[] = []
  for (const rating of ratings) {
    if (rating.entryKind === 'payment') {
      const entry = paymentOf.get(rating.entryId)
      if (!entry || entry.userId !== rating.userId) { gone.push(rating.id); continue }
      const key = passengerKeyOf(paymentPassenger(entry))
      if (key !== rating.passengerKey) {
        if (key) renamed.push({ id: rating.id, key })
        continue
      }
      checked.push({ rating, companyId: entry.companyId })
    } else if (rating.entryKind === 'hourly') {
      const entry = hourOf.get(rating.entryId)
      if (!entry || entry.userId !== rating.userId) { gone.push(rating.id); continue }
      checked.push({ rating, companyId: entry.companyId })
    }
  }
  await tidy(gone, renamed)
  return checked
}

/** Lo que encontró checkedRatings para limpiar: si falla, se intenta en la próxima vez */
async function tidy(gone: string[], renamed: { id: string; key: string }[]) {
  try {
    if (gone.length > 0) await prisma.passengerRating.deleteMany({ where: { id: { in: gone } } })
    for (const { id, key } of renamed) await prisma.passengerRating.update({ where: { id }, data: { passengerKey: key } })
  } catch (error) {
    console.error('Error tidying passenger ratings:', error)
  }
}

const sameTrip = (target: Target, rating: PassengerRating, viewer: string) =>
  rating.userId === viewer && target.same.some(entry => entry.kind === rating.entryKind && entry.id === rating.entryId)

/** Lo que ves del pasajero de cada trabajo, por id */
async function viewsOf(userId: string, targets: Target[]): Promise<Map<string, PassengerRatingView>> {
  const views = new Map<string, PassengerRatingView>()
  if (targets.length === 0) return views
  const keys = [...new Set(targets.map(target => target.key).filter((key): key is string => key !== null))]
  const jobs = targets.filter(target => target.kind !== 'upcoming').map(target => ({ entryKind: target.kind, entryId: target.id }))
  const [checked, mine] = await Promise.all([
    checkedRatings(keys),
    jobs.length > 0
      ? prisma.passengerRating.findMany({ where: { userId, OR: jobs }, select: { entryKind: true, entryId: true, level: true } })
      : Promise.resolve([]),
  ])
  const raters = [...new Set([userId, ...checked.map(item => item.rating.userId)])]
  const [larrys, profiles] = await Promise.all([
    larrysOf(raters),
    prisma.driverProfile.findMany({ where: { userId: { in: raters } }, select: { userId: true, displayName: true } }),
  ])
  const nameOf = new Map(profiles.map(profile => [profile.userId, profile.displayName]))
  const viewer = larrys.get(userId) ?? NOT_LARRYS
  for (const target of targets) {
    const own = mine.find(row => row.entryKind === target.kind && row.entryId === target.id)
    const shared = viewer.member && (target.kind === 'upcoming' || isLarrys(viewer, target.entryKind, target.companyId))
    const seen = new Set<string>()
    const ratings: DriverRating[] = []
    for (const { rating, companyId } of target.key ? checked : []) {
      if (rating.passengerKey !== target.key || sameTrip(target, rating, userId) || seen.has(rating.userId)) continue
      const kind = rating.entryKind as RatingEntryKind
      const rater = larrys.get(rating.userId) ?? NOT_LARRYS
      // De Larry's: solo lo de los choferes de Larry's en sus trabajos de Larry's.
      // Si no: solo lo tuyo, del mismo tipo de trabajo y de la misma compañía
      const visible = shared
        ? rater.member && isLarrys(rater, kind, companyId)
        : rating.userId === userId && kind === target.entryKind && companyId === target.companyId
      if (!visible) continue
      seen.add(rating.userId)
      const you = rating.userId === userId
      ratings.push({ driver: you ? 'Tú' : nameOf.get(rating.userId) ?? 'Un chofer', you, level: rating.level as RatingLevel, at: rating.updatedAt.toISOString() })
    }
    views.set(target.id, { named: target.key !== null, mine: own ? own.level as RatingLevel : null, ratings, shared })
  }
  return views
}

/** Lo que ves del pasajero de esos trabajos tuyos (o próximos), por id */
export async function passengerRatings(userId: string, kind: LookupKind, ids: string[]): Promise<Record<string, PassengerRatingView>> {
  const targets = await targetsOf(userId, kind, ids)
  const views = await withRatingTables(() => viewsOf(userId, targets))
  return Object.fromEntries(targets.map(target => [target.id, views.get(target.id) ?? NO_RATINGS]))
}

// ── Calificar ────────────────────────────────────────────────────────────────

export interface RatedJob {
  view: PassengerRatingView
  driverName: string
}

/** Tu nombre para los ratings (null si todavía no lo diste) */
export async function driverNameOf(userId: string): Promise<string | null> {
  const profile = await withRatingTables(() => prisma.driverProfile.findUnique({ where: { userId }, select: { displayName: true } }))
  return profile?.displayName ?? null
}

/** El nombre de tu cuenta, para proponerlo la primera vez */
export async function suggestedDriverName(userId: string): Promise<string | null> {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { name: true } })
  return cleanDriverName(user?.name ?? '')
}

export async function setDriverName(userId: string, value: unknown): Promise<Result<string>> {
  const name = cleanDriverName(value)
  if (!name) return { ok: false, error: 'Escribe tu nombre (hasta 40 letras)' }
  await withRatingTables(() => prisma.driverProfile.upsert({
    where: { userId },
    create: { userId, displayName: name },
    update: { displayName: name },
  }))
  return { ok: true, value: name }
}

/**
 * Tu rating del pasajero de un trabajo tuyo terminado. La primera vez manda
 * también tu nombre (`driverName`); sin él y sin uno guardado, pide el nombre.
 */
export async function rateJob(userId: string, kind: RatingEntryKind, id: string, level: RatingLevel, driverName?: unknown): Promise<Result<RatedJob>> {
  const [target] = await targetsOf(userId, kind, [id])
  if (!target) return { ok: false, error: 'Trabajo no encontrado', status: 404 }
  if (!target.closed) return { ok: false, error: kind === 'payment' ? 'Primero cierra el trabajo' : 'Primero termina el turno', status: 409 }
  if (!target.key) return { ok: false, error: 'Para calificar al pasajero, el trabajo necesita su nombre y apellido' }
  const passengerKey = target.key
  let name: string | null
  if (driverName !== undefined && driverName !== null) {
    const saved = await setDriverName(userId, driverName)
    if (!saved.ok) return saved
    name = saved.value
  } else {
    name = await driverNameOf(userId)
    if (!name) return { ok: false, error: 'Escribe tu nombre para los ratings', status: 409, needName: true }
  }
  await withRatingTables(() => prisma.passengerRating.upsert({
    where: { userId_entryKind_entryId: { userId, entryKind: kind, entryId: id } },
    create: { userId, entryKind: kind, entryId: id, passengerKey, level },
    update: { passengerKey, level },
  }))
  const views = await viewsOf(userId, [target])
  return { ok: true, value: { view: views.get(id) ?? NO_RATINGS, driverName: name } }
}

/** Quitar tu rating de un trabajo */
export async function unrateJob(userId: string, kind: RatingEntryKind, id: string): Promise<Result<PassengerRatingView>> {
  const [target] = await targetsOf(userId, kind, [id])
  if (!target) return { ok: false, error: 'Trabajo no encontrado', status: 404 }
  const views = await withRatingTables(async () => {
    await prisma.passengerRating.deleteMany({ where: { userId, entryKind: kind, entryId: id } })
    return viewsOf(userId, [target])
  })
  return { ok: true, value: views.get(id) ?? NO_RATINGS }
}

// ── Cuando el trabajo cambia ─────────────────────────────────────────────────
// Van aparte de lo que se guarda: si fallan, el trabajo igual se guarda, y
// checkedRatings no deja ver un rating que ya no cuadra con su trabajo.

function quietly(what: string, error: unknown) {
  if (!isMissingTable(error)) console.error(`Error ${what} passenger rating:`, error)
}

/** Cambió el pasajero de un trabajo de Por Pago: su rating pasa al nombre nuevo */
export async function refreshPaymentRating(userId: string, entryId: string): Promise<void> {
  try {
    await withRatingTables(async () => {
      const rating = await prisma.passengerRating.findUnique({ where: { userId_entryKind_entryId: { userId, entryKind: 'payment', entryId } } })
      if (!rating) return
      const entry = await prisma.paymentEntry.findFirst({ where: { id: entryId, userId }, select: PAYMENT_NAMES })
      const key = entry ? passengerKeyOf(paymentPassenger(entry)) : null
      if (key && key !== rating.passengerKey) await prisma.passengerRating.update({ where: { id: rating.id }, data: { passengerKey: key } })
    })
  } catch (error) {
    quietly('refreshing', error)
  }
}

/** Se borró el trabajo: su rating también */
export async function forgetRating(userId: string, kind: RatingEntryKind, entryId: string): Promise<void> {
  try {
    await withRatingTables(() => prisma.passengerRating.deleteMany({ where: { userId, entryKind: kind, entryId } }))
  } catch (error) {
    quietly('deleting', error)
  }
}

/**
 * Un trabajo de Por Pago pasó a Por Hora (o se juntó con el que ya estaba ahí):
 * su rating sigue con el viaje. Si los dos tenían, queda el más nuevo.
 */
export async function movePaymentRating(userId: string, paymentEntryId: string, timeEntryId: string): Promise<void> {
  try {
    await withRatingTables(async () => {
      const from = await prisma.passengerRating.findUnique({ where: { userId_entryKind_entryId: { userId, entryKind: 'payment', entryId: paymentEntryId } } })
      if (!from) return
      const to = await prisma.passengerRating.findUnique({ where: { userId_entryKind_entryId: { userId, entryKind: 'hourly', entryId: timeEntryId } } })
      if (to && to.updatedAt >= from.updatedAt) {
        await prisma.passengerRating.delete({ where: { id: from.id } })
        return
      }
      await prisma.$transaction([
        ...(to ? [prisma.passengerRating.delete({ where: { id: to.id } })] : []),
        prisma.passengerRating.update({ where: { id: from.id }, data: { entryKind: 'hourly', entryId: timeEntryId } }),
      ])
    })
  } catch (error) {
    quietly('moving', error)
  }
}
