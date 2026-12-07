// Gasolina de cada trabajo, "de tanque lleno a tanque lleno": al llenar el
// tanque, lo que entra es lo que se gastó desde el llenado anterior. Ese gasto
// (con las recargas a medias de en medio) se reparte entre los trabajos hechos
// entre los dos llenados según sus millas, o según su tiempo si no las tienen.
// Los trabajos después del último llenado se estiman con lo que costó la milla
// (o la hora) en el tanque anterior, hasta que se vuelva a llenar.
//
// Con el tamaño del tanque, una recarga a medias que dice hasta dónde quedó la
// aguja también cierra un tramo: lo gastado = lo que había después de echar la
// vez anterior + lo que se echó en el tramo − lo que quedó ahora. Es aproximado
// (la aguja va en octavos), pero el error no se acumula: entre dos tanques
// llenos lo gastado suma exacto lo que se echó, y lo pagado en ese tramo se
// reparte entre sus partes según los galones de cada una. Si la aguja no cuadra
// (más gasolina de la posible, o faltan galones), esa recarga solo se suma.
// Sin dependencias del servidor: lo usan la API y la app.

// Lo que la compañía paga para la gasolina en cada viaje (Fuel Surcharge, TMP
// Fuel) se resta del gasto del trabajo en vez de contarse como ganancia.
//
// Con el Trip del tablero de la jornada (ver trip-meter.ts), los galones que
// marcó el carro ese día se reparten entre los trabajos del día, y en su tanque
// esos trabajos pesan esos galones; los demás, como siempre. Lo que costó el
// tanque no cambia: lo dicen los tickets.

import { floridaWallTimeToUTC } from './utils'
import { fuelNetOf } from './fuel'

/** Con qué se repartió la gasolina de un trabajo */
export type FuelBasis = 'meter' | 'miles' | 'hours' | 'even'

export interface TankTicket {
  id: string
  /** Instante del llenado (ms); sin hora se toma el final del día */
  at: number
  date: string
  time: string | null
  total: number
  /** Galones (o total ÷ precio si el ticket no los trae); null si no se sabe */
  gallons: number | null
  fullTank: boolean
  /** Recarga a medias: hasta dónde quedó la aguja (fracción del tanque); null si no se sabe */
  level: number | null
}

export interface TankJob {
  id: string
  /** Trabajo de Por Pago o turno de Por Hora */
  kind: 'payment' | 'hourly'
  /** Inicio del trabajo (ms) */
  at: number
  /** YYYY-MM-DD */
  date: string
  /** ISO */
  startTime: string
  jobNumber: string | null
  companyName: string | null
  companyColor: string | null
  /** Lo ganado (sin lo que te devuelven) */
  earned: number
  /** Lo que la compañía pagó para la gasolina, dentro de lo ganado (Fuel Surcharge, TMP Fuel) */
  fuelBack: number
  miles: number | null
  hours: number
  /** Su parte de los galones que marcó el Trip en la jornada; null si ese día no se midió (o no cuadra) */
  meterGallons: number | null
}

export interface JobFuel {
  job: TankJob
  /** Gasolina que se llevó el trabajo */
  cost: number
  /** Lo que te pagaron para gasolina que se restó del gasto (no pasa del gasto) */
  fuelBack: number
  /** Gasto real: cost − fuelBack */
  net: number
  /** Lo ganado sin lo que se restó del gasto */
  earned: number
  gallons: number | null
  /** % de lo ganado que se llevó la gasolina real (null si no ganó nada) */
  share: number | null
  /** Sin subsidio: % de todo lo ganado que se llevó la gasolina entera */
  grossShare: number | null
  basis: FuelBasis
  /** El tanque de este trabajo aún no se vuelve a llenar (o no se sabe cuándo se llenó antes) */
  estimated: boolean
  /** Su tramo se midió con la aguja (aproximado) */
  gauge: boolean
}

export interface TankFill {
  date: string
  time: string | null
  at: number
  /** Hasta dónde quedó la aguja; null = tanque lleno */
  level: number | null
}

/**
 * Un "lleno" que no cuadra con la aguja anotada antes: entró menos de lo que
 * faltaba para llenar según esa aguja (o el lleno fue a medias, o la aguja se
 * marcó mal). Esa aguja no se usa.
 */
export interface FillMismatch {
  /** La recarga a medias cuya aguja no cuadra */
  needle: TankFill
  /** Galones que faltaban para llenar según esa aguja */
  missing: number
  /** Galones que entraron hasta el "lleno" (con las recargas de en medio) */
  gallons: number
}

export interface TankCycle {
  /** Llenado que abre el tanque */
  from: TankFill
  /** Llenado que lo cierra; null = el tanque actual (aún no se vuelve a llenar) */
  to: TankFill | null
  /** Lo que costó la gasolina del tanque (en el actual: lo estimado de sus trabajos) */
  cost: number
  /** Lo pagado en los tickets que lo cierran (las recargas de en medio y el llenado; en el actual, lo echado desde que se abrió) */
  bought: number[]
  /** Lo pagado en el llenado que lo abre: repuso lo gastado antes, no cuenta en este tanque */
  opening: number
  /** Todo lo que la compañía pagó para gasolina en sus trabajos (puede pasar de la gasolina) */
  paid: number
  /** Lo que te pagaron para gasolina restado del gasto (no pasa de la gasolina del tanque) */
  fuelBack: number
  /** Gasto real: cost − fuelBack */
  net: number
  gallons: number | null
  pricePerGallon: number | null
  /** Tickets que cierran el tanque (el llenado y las recargas a medias de en medio) */
  tickets: number
  /** Lo ganado en sus trabajos sin lo que se restó del gasto */
  earned: number
  /** % de lo ganado que se llevó la gasolina real */
  share: number | null
  /** Sin subsidio: % de todo lo ganado que se llevó la gasolina entera */
  grossShare: number | null
  /** Tanque actual sin un tanque anterior con qué estimar: sus trabajos van sin monto */
  unpriced: boolean
  /** Algún extremo es una recarga a medias: lo gastado se midió con la aguja (aproximado) */
  gauge: boolean
  /** Con la aguja: lo que había, lo que se echó y lo que quedó (galones) */
  levels: TankLevels | null
  /** Tanque actual: lo que echaste a medias desde el llenado (se suma al volver a llenar) */
  topUp: TopUp | null
  /** El llenado que lo cierra no cuadra con una aguja de antes */
  mismatch: FillMismatch | null
  jobs: JobFuel[]
}

/** Galones gastados con la aguja: había + se echó − quedó */
export interface TankLevels {
  before: number
  bought: number
  after: number
}

export interface TopUp {
  total: number
  /** null si algún ticket no trae los galones */
  gallons: number | null
  count: number
}

/** Compañía cuyos trabajos se hacen (o no) con el vehículo del usuario */
export interface VehicleSource {
  id: string
  kind: 'payment' | 'hourly'
  name: string
  color: string
  usesVehicle: boolean
}

/** Gasolina de un trabajo y el tanque en que se hizo (lo que devuelve la API) */
export type JobFuelResult =
  | { usesVehicle: false }
  | { usesVehicle: true; fuel: JobFuel | null; cycle: Omit<TankCycle, 'jobs'> | null; jobs: number }

export interface TankResult {
  /** Del más viejo al más nuevo; el actual (si se pidió) va al final */
  cycles: TankCycle[]
  /** Trabajos de antes del primer llenado anotado (estimados con el primer tanque) */
  before: JobFuel[]
  /** Llenados (tanque lleno o con la aguja) que abren o cierran un tanque */
  points: number
}

interface Rate {
  cost: number
  gallons: number | null
}

interface CycleRates {
  /** Lo que costó el galón (para los trabajos medidos con el Trip) */
  perGallon: Rate | null
  perMile: Rate | null
  perHour: Rate | null
  perJob: Rate | null
}

const cents = (n: number) => Math.round(n * 100) / 100
const sum = (values: readonly number[]) => values.reduce((total, n) => total + n, 0)

/** Instante de un llenado en Florida; sin hora se toma el final del día */
export function fillInstant(date: string, time: string | null): number {
  const [y, m, d] = date.split('-').map(Number)
  const [h, min] = (time ?? '23:59').split(':').map(Number)
  return floridaWallTimeToUTC(y, m, d, h, min).getTime()
}

/** Galones del ticket o, si no los trae, total ÷ precio por galón */
export function ticketGallons(total: number, gallons: number | null, pricePerGallon: number | null): number | null {
  if (gallons !== null && gallons > 0) return gallons
  if (pricePerGallon !== null && pricePerGallon > 0) return Math.round((total / pricePerGallon) * 1000) / 1000
  return null
}

const hasMiles = (job: TankJob) => job.miles !== null && job.miles > 0

type Weight = { weight: number; basis: FuelBasis }

/**
 * Peso de cada trabajo en el reparto: millas si todos las tienen; si no, el
 * tiempo (convertido a "millas" con las millas por hora de los que sí las
 * tienen); y si falta el tiempo, partes iguales.
 */
function weightsOf(jobs: readonly TankJob[]): Weight[] {
  if (jobs.every(hasMiles)) return jobs.map(job => ({ weight: job.miles!, basis: 'miles' as const }))
  if (jobs.every(job => job.hours > 0)) {
    const both = jobs.filter(hasMiles)
    const bothHours = sum(both.map(job => job.hours))
    const milesPerHour = both.length > 0 && bothHours > 0 ? sum(both.map(job => job.miles!)) / bothHours : null
    return jobs.map(job => (hasMiles(job) && milesPerHour !== null
      ? { weight: job.miles!, basis: 'miles' as const }
      : { weight: milesPerHour === null ? job.hours : job.hours * milesPerHour, basis: 'hours' as const }))
  }
  return jobs.map(() => ({ weight: 1, basis: 'even' as const }))
}

/**
 * Los galones que marcó el Trip en cada jornada (`dayGallons`, por día) se
 * reparten entre los trabajos de ese día según sus millas (o su tiempo, o en
 * partes iguales). Los de días sin medir quedan sin `meterGallons`.
 */
export function withDayMeters(jobs: readonly TankJob[], dayGallons: ReadonlyMap<string, number>): TankJob[] {
  const shares = new Map<TankJob, number>()
  for (const [date, gallons] of dayGallons) {
    const dayJobs = jobs.filter(job => job.date === date)
    const weights = weightsOf(dayJobs).map(w => w.weight)
    const total = sum(weights)
    if (total <= 0) continue
    dayJobs.forEach((job, i) => shares.set(job, gallons3((gallons * weights[i]) / total)))
  }
  return jobs.map(job => ({ ...job, meterGallons: shares.get(job) ?? null }))
}

/**
 * Peso de cada trabajo en el reparto del tanque con el Trip de la jornada: los
 * de días medidos pesan sus galones; los demás, su peso de siempre convertido
 * a galones con lo que gastaron los medidos de ese tanque por milla (u hora).
 * Sin trabajos medidos queda el peso de siempre.
 */
function fuelWeights(jobs: readonly TankJob[], base: readonly Weight[]): Weight[] {
  const metered = jobs.flatMap((job, i) => (job.meterGallons === null ? [] : [{ gallons: job.meterGallons, base: base[i].weight }]))
  if (metered.length === 0) return [...base]
  const meteredBase = sum(metered.map(m => m.base))
  if (metered.length < jobs.length && meteredBase <= 0) return [...base]
  const gallonsPerUnit = meteredBase > 0 ? sum(metered.map(m => m.gallons)) / meteredBase : 0
  return jobs.map((job, i) => (job.meterGallons === null
    ? { weight: base[i].weight * gallonsPerUnit, basis: base[i].basis }
    : { weight: job.meterGallons, basis: 'meter' as const }))
}

/** Reparte un monto en centavos según los pesos; lo que sobra del redondeo va al de más peso */
function splitCents(amount: number, weights: readonly number[]): number[] {
  const total = sum(weights)
  if (total <= 0) return weights.map(() => 0)
  const parts = weights.map(w => cents((amount * w) / total))
  const diff = cents(amount - sum(parts))
  if (diff !== 0) {
    const biggest = weights.indexOf(Math.max(...weights))
    parts[biggest] = cents(parts[biggest] + diff)
  }
  return parts
}

const gallons3 = (n: number) => Math.round(n * 1000) / 1000

/** Galones de todos los tickets, o null si alguno no los trae */
function gallonsOf(tickets: readonly TankTicket[]): number | null {
  return tickets.every(t => t.gallons !== null) ? gallons3(sum(tickets.map(t => t.gallons!))) : null
}

/** Llenado que abre o cierra un tanque: tanque lleno, o recarga a medias con la aguja */
interface Point {
  /** Posición del ticket en la lista ordenada */
  index: number
  ticket: TankTicket
  full: boolean
  /** Galones en el tanque después de echar (null en un lleno sin el tamaño del tanque) */
  contents: number | null
  /** Lleno que no cuadra con la aguja de antes */
  mismatch?: FillMismatch
}

/** Un tramo entre dos llenados, con lo que costó la gasolina que se gastó en él */
interface Period {
  from: Point
  to: Point
  /** Tickets que lo cierran (las recargas de en medio y el llenado final) */
  tickets: TankTicket[]
  cost: number
  gallons: number | null
  gauge: boolean
  levels: TankLevels | null
}

function pointOf(ticket: TankTicket, index: number, capacity: number | null): Point | null {
  if (ticket.fullTank) return { index, ticket, full: true, contents: capacity }
  if (capacity === null || ticket.level === null || ticket.gallons === null) return null
  // Después de echar hay al menos lo que se echó, y nunca más de lo que cabe
  const contents = Math.min(capacity, Math.max(ticket.level * capacity, ticket.gallons))
  return { index, ticket, full: false, contents }
}

/** Galones gastados entre dos llenados (null si no se puede saber: falta el tamaño o algunos galones) */
function usedBetween(from: Point, to: Point, tickets: readonly TankTicket[]): number | null {
  const bought = gallonsOf(tickets)
  if (from.contents === null || to.contents === null || bought === null) return null
  return gallons3(from.contents + bought - to.contents)
}

/** ¿Se puede cerrar un tramo entre estos dos llenados? */
function closes(from: Point, to: Point, tickets: readonly TankTicket[]): boolean {
  if (from.full && to.full) return true
  const used = usedBetween(from, to, tickets)
  return used !== null && used >= 0
}

/** ¿Entró en el lleno menos de lo que faltaba según la aguja de antes? (imposible: algo se anotó mal) */
function mismatchOf(needle: Point, fill: Point, between: readonly TankTicket[]): FillMismatch | null {
  const gallons = gallonsOf(between)
  if (needle.full || !fill.full || needle.contents === null || fill.contents === null || gallons === null) return null
  const missing = gallons3(fill.contents - needle.contents)
  return gallons < missing ? { needle: fillOf(needle), missing, gallons } : null
}

/**
 * Llenados que cierran tramos, en orden. Un tanque lleno siempre cierra. Una
 * recarga con la aguja cierra si cuadra con el llenado anterior; si no, solo se
 * suma (y si con ella no cuadra el siguiente lleno, se quita la aguja de antes
 * y el lleno queda marcado para revisarlo).
 */
function tankPoints(tickets: readonly TankTicket[], capacity: number | null): Point[] {
  const points: Point[] = []
  tickets.forEach((ticket, index) => {
    const point = pointOf(ticket, index, capacity)
    if (!point) return
    let mismatch: FillMismatch | null = null
    while (points.length > 0) {
      const last = points[points.length - 1]
      const between = tickets.slice(last.index + 1, index + 1)
      if (closes(last, point, between)) break
      if (!point.full) return
      // Un lleno siempre cierra: la aguja de antes no cuadra, esa recarga solo se suma
      mismatch ??= mismatchOf(last, point, between)
      points.pop()
    }
    points.push(mismatch ? { ...point, mismatch } : point)
  })
  return points
}

/**
 * Tramos entre los llenados con lo que costó la gasolina gastada en cada uno.
 * De lleno a lleno: lo pagado. Con la aguja: los galones gastados al precio de
 * lo que se echó en el tramo; y entre dos llenos, lo pagado en todo ese trecho
 * se reparte entre sus tramos según los galones (así cuadra exacto).
 */
function periodsOf(tickets: readonly TankTicket[], points: readonly Point[]): Period[] {
  const periods: Period[] = []
  for (let i = 1; i < points.length; i++) {
    const from = points[i - 1]
    const to = points[i]
    const between = tickets.slice(from.index + 1, to.index + 1)
    const paid = cents(sum(between.map(t => t.total)))
    if (from.full && to.full) {
      periods.push({ from, to, tickets: between, cost: paid, gallons: gallonsOf(between), gauge: false, levels: null })
    } else {
      const used = usedBetween(from, to, between) ?? 0
      const bought = gallonsOf(between) ?? 0
      const levels = from.contents !== null && to.contents !== null ? { before: gallons3(from.contents), bought, after: gallons3(to.contents) } : null
      periods.push({ from, to, tickets: between, cost: bought > 0 ? cents((used * paid) / bought) : 0, gallons: used, gauge: true, levels })
    }
  }

  let spanStart = -1
  periods.forEach((period, i) => {
    if (period.from.full) spanStart = i
    if (!period.to.full || spanStart < 0 || i === spanStart) return
    const span = periods.slice(spanStart, i + 1)
    const costs = splitCents(cents(sum(span.map(p => sum(p.tickets.map(t => t.total))))), span.map(p => p.gallons ?? 0))
    span.forEach((p, k) => { p.cost = costs[k] })
  })
  return periods
}

function fillOf(point: Point): TankFill {
  return { date: point.ticket.date, time: point.ticket.time, at: point.ticket.at, level: point.full ? null : point.ticket.level }
}

function jobFuel(job: TankJob, cost: number, gallons: number | null, basis: FuelBasis, estimated: boolean, gauge = false): JobFuel {
  const { fuelBack, net, earned, share, grossShare } = fuelNetOf(cost, job.earned, job.fuelBack)
  return { job, cost, fuelBack, net, earned, gallons, share, grossShare, basis, estimated, gauge }
}

/**
 * Gasto real y lo ganado en los trabajos de un tanque: todo lo que pagaron para
 * gasolina en esos trabajos se resta de toda la gasolina del tanque (sin pasar
 * de ella; lo que sobra queda como ganancia).
 */
function cycleTotals(cost: number, jobs: readonly TankJob[]) {
  const gross = cents(sum(jobs.map(job => job.earned)))
  const paid = cents(sum(jobs.map(job => job.fuelBack)))
  return { paid, ...fuelNetOf(cost, gross, paid) }
}

/** Tanque cerrado: su gasto repartido entre sus trabajos, y lo que costó la milla, la hora y el trabajo */
function closedCycle(period: Period, jobs: readonly TankJob[]): { cycle: TankCycle; rates: CycleRates } {
  const { cost, gallons, gauge } = period
  const base = weightsOf(jobs)
  const weights = fuelWeights(jobs, base)
  const costs = splitCents(cost, weights.map(w => w.weight))
  const totalWeight = sum(weights.map(w => w.weight))
  const fuels = jobs.map((job, i) => jobFuel(
    job,
    costs[i],
    gallons === null || totalWeight <= 0 ? null : Math.round(((gallons * weights[i].weight) / totalWeight) * 100) / 100,
    weights[i].basis,
    false,
    gauge,
  ))
  const totals = cycleTotals(cost, jobs)

  // Para estimar otros trabajos: con el peso de siempre (en millas) y, para los
  // medidos con el Trip, con lo que costó el galón
  const rate = (units: number): Rate | null => (units > 0 ? { cost: cost / units, gallons: gallons === null ? null : gallons / units } : null)
  const inMiles = jobs.length > 0 && base.some(w => w.basis === 'miles')
  const rates: CycleRates = {
    perGallon: gallons !== null && gallons > 0 && cost > 0 ? { cost: cost / gallons, gallons: 1 } : null,
    perMile: inMiles ? rate(sum(base.map(w => w.weight))) : null,
    perHour: jobs.length > 0 && jobs.every(job => job.hours > 0) ? rate(sum(jobs.map(job => job.hours))) : null,
    perJob: rate(jobs.length),
  }

  return {
    cycle: {
      from: fillOf(period.from),
      to: fillOf(period.to),
      cost,
      bought: period.tickets.map(t => t.total),
      opening: period.from.ticket.total,
      paid: totals.paid,
      fuelBack: totals.fuelBack,
      net: totals.net,
      gallons,
      pricePerGallon: gallons ? Math.round((cost / gallons) * 1000) / 1000 : null,
      tickets: period.tickets.length,
      earned: totals.earned,
      share: totals.share,
      grossShare: totals.grossShare,
      unpriced: false,
      gauge,
      levels: period.levels,
      topUp: null,
      mismatch: period.to.mismatch ?? null,
      jobs: fuels,
    },
    rates,
  }
}

/** Total y galones de unas recargas a medias (null si no hay) */
function topUpOf(tickets: readonly TankTicket[]): TopUp | null {
  if (tickets.length === 0) return null
  return {
    total: cents(sum(tickets.map(t => t.total))),
    gallons: tickets.every(t => t.gallons !== null) ? Math.round(sum(tickets.map(t => t.gallons!)) * 1000) / 1000 : null,
    count: tickets.length,
  }
}

/** Gasolina estimada de un trabajo con lo que costó la milla, la hora o el trabajo en otro tanque */
function estimate(job: TankJob, rates: CycleRates): JobFuel | null {
  let units: number
  let rate: Rate
  let basis: FuelBasis
  if (job.meterGallons !== null && rates.perGallon) {
    units = job.meterGallons
    rate = rates.perGallon
    basis = 'meter'
  } else if (hasMiles(job) && rates.perMile) {
    units = job.miles!
    rate = rates.perMile
    basis = 'miles'
  } else if (job.hours > 0 && rates.perHour) {
    units = job.hours
    rate = rates.perHour
    basis = 'hours'
  } else if (rates.perJob) {
    units = 1
    rate = rates.perJob
    basis = 'even'
  } else {
    return null
  }
  return jobFuel(job, cents(rate.cost * units), rate.gallons === null ? null : Math.round(rate.gallons * units * 100) / 100, basis, true)
}

const byTime = <T extends { at: number }>(a: T, b: T) => a.at - b.at

/**
 * Tanques entre los llenados de `tickets` y la gasolina de cada trabajo.
 * Con `open`, el tanque después del último llenado sale al final, estimado.
 * `capacity`: galones que le caben al tanque (sin él, solo cuentan los llenos).
 * La lista debe empezar en un tanque lleno (o en el primer ticket): así cada
 * tramo sale igual sin importar desde dónde se pida.
 */
export function buildTankCycles(tickets: readonly TankTicket[], jobs: readonly TankJob[], open: boolean, capacity: number | null = null): TankResult {
  const sortedTickets = [...tickets].sort(byTime)
  const sortedJobs = [...jobs].sort(byTime)
  const size = capacity !== null && capacity > 0 ? capacity : null
  const points = tankPoints(sortedTickets, size)
  if (points.length === 0) return { cycles: [], before: [], points: 0 }

  const closed = periodsOf(sortedTickets, points).map(period => closedCycle(
    period,
    sortedJobs.filter(job => job.at >= period.from.ticket.at && job.at < period.to.ticket.at),
  ))
  const withRates = closed.filter(c => c.rates.perJob !== null)
  const cycles = closed.map(c => c.cycle)

  // Antes del primer llenado no se sabe cuánto había: se estima con el primer tanque
  const first = points[0].ticket
  const before = withRates.length === 0 ? [] : sortedJobs
    .filter(job => job.at < first.at)
    .map(job => estimate(job, withRates[0].rates))
    .filter((fuel): fuel is JobFuel => fuel !== null)

  if (open) {
    const lastPoint = points[points.length - 1]
    const last = lastPoint.ticket
    const latest = withRates[withRates.length - 1]
    const openJobs = sortedJobs.filter(job => job.at >= last.at)
    const fuels = latest ? openJobs.map(job => estimate(job, latest.rates)).filter((fuel): fuel is JobFuel => fuel !== null) : []
    const cost = cents(sum(fuels.map(f => f.cost)))
    const totals = cycleTotals(cost, openJobs)
    const gallons = fuels.length > 0 && fuels.every(f => f.gallons !== null) ? Math.round(sum(fuels.map(f => f.gallons!)) * 100) / 100 : null
    const topUps = sortedTickets.slice(lastPoint.index + 1)
    cycles.push({
      from: fillOf(lastPoint),
      to: null,
      cost,
      bought: topUps.map(t => t.total),
      opening: last.total,
      paid: totals.paid,
      fuelBack: totals.fuelBack,
      net: totals.net,
      gallons,
      pricePerGallon: latest?.cycle.pricePerGallon ?? null,
      tickets: topUps.length,
      earned: totals.earned,
      share: fuels.length > 0 ? totals.share : null,
      grossShare: fuels.length > 0 ? totals.grossShare : null,
      unpriced: !latest,
      gauge: false,
      levels: null,
      topUp: topUpOf(topUps),
      mismatch: null,
      // Sin un tanque anterior no hay con qué estimar: se listan sin monto
      jobs: latest ? fuels : openJobs.map(job => ({ job, cost: 0, fuelBack: 0, net: 0, earned: job.earned, gallons: null, share: null, grossShare: null, basis: 'even' as const, estimated: true, gauge: false })),
    })
  }

  return { cycles, before, points: points.length }
}

/** "según las millas" */
export function basisLabel(basis: FuelBasis): string {
  if (basis === 'meter') return 'según el Trip del día'
  if (basis === 'miles') return 'según las millas'
  if (basis === 'hours') return 'según el tiempo'
  return 'en partes iguales'
}
