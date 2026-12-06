// Gasolina de cada trabajo, "de tanque lleno a tanque lleno": al llenar el
// tanque, lo que entra es lo que se gastó desde el llenado anterior. Ese gasto
// (con las recargas a medias de en medio) se reparte entre los trabajos hechos
// entre los dos llenados según sus millas, o según su tiempo si no las tienen.
// Los trabajos después del último llenado se estiman con lo que costó la milla
// (o la hora) en el tanque anterior, hasta que se vuelva a llenar.
// Sin dependencias del servidor: lo usan la API y la app.

// Lo que la compañía paga para la gasolina en cada viaje (Fuel Surcharge, TMP
// Fuel) se resta del gasto del trabajo en vez de contarse como ganancia.

import { floridaWallTimeToUTC } from './utils'
import { fuelNetOf, percentOf } from './fuel'

/** Con qué se repartió la gasolina de un trabajo */
export type FuelBasis = 'miles' | 'hours' | 'even'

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
}

export interface TankFill {
  date: string
  time: string | null
  at: number
}

export interface TankCycle {
  /** Llenado que abre el tanque */
  from: TankFill
  /** Llenado que lo cierra; null = el tanque actual (aún no se vuelve a llenar) */
  to: TankFill | null
  /** Lo que costó la gasolina del tanque (en el actual: lo estimado de sus trabajos) */
  cost: number
  /** Lo que te pagaron para gasolina en sus trabajos, restado del gasto */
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
  /** Tanque actual: lo que echaste a medias desde el llenado (se suma al volver a llenar) */
  topUp: TopUp | null
  jobs: JobFuel[]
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
}

interface Rate {
  cost: number
  gallons: number | null
}

interface CycleRates {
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

/**
 * Peso de cada trabajo en el reparto: millas si todos las tienen; si no, el
 * tiempo (convertido a "millas" con las millas por hora de los que sí las
 * tienen); y si falta el tiempo, partes iguales.
 */
function weightsOf(jobs: readonly TankJob[]): { weight: number; basis: FuelBasis }[] {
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

function fillOf(ticket: TankTicket): TankFill {
  return { date: ticket.date, time: ticket.time, at: ticket.at }
}

function jobFuel(job: TankJob, cost: number, gallons: number | null, basis: FuelBasis, estimated: boolean): JobFuel {
  const { fuelBack, net, earned, share, grossShare } = fuelNetOf(cost, job.earned, job.fuelBack)
  return { job, cost, fuelBack, net, earned, gallons, share, grossShare, basis, estimated }
}

/** Gasto real y lo ganado de los trabajos de un tanque (ya con lo que pagaron para gasolina restado) */
function cycleTotals(cost: number, fuels: readonly JobFuel[], jobs: readonly TankJob[]) {
  const fuelBack = cents(sum(fuels.map(f => f.fuelBack)))
  const net = cents(cost - fuelBack)
  const gross = cents(sum(jobs.map(job => job.earned)))
  const earned = cents(gross - fuelBack)
  return { fuelBack, net, earned, share: percentOf(net, earned), grossShare: percentOf(cost, gross) }
}

/** Tanque cerrado: su gasto repartido entre sus trabajos, y lo que costó la milla, la hora y el trabajo */
function closedCycle(from: TankTicket, to: TankTicket, tickets: readonly TankTicket[], jobs: readonly TankJob[]): { cycle: TankCycle; rates: CycleRates } {
  const cost = cents(sum(tickets.map(t => t.total)))
  const gallons = tickets.every(t => t.gallons !== null) ? Math.round(sum(tickets.map(t => t.gallons!)) * 1000) / 1000 : null
  const weights = weightsOf(jobs)
  const costs = splitCents(cost, weights.map(w => w.weight))
  const totalWeight = sum(weights.map(w => w.weight))
  const fuels = jobs.map((job, i) => jobFuel(
    job,
    costs[i],
    gallons === null || totalWeight <= 0 ? null : Math.round(((gallons * weights[i].weight) / totalWeight) * 100) / 100,
    weights[i].basis,
    false,
  ))
  const totals = cycleTotals(cost, fuels, jobs)

  const rate = (units: number): Rate | null => (units > 0 ? { cost: cost / units, gallons: gallons === null ? null : gallons / units } : null)
  const inMiles = jobs.length > 0 && weights.some(w => w.basis === 'miles')
  const rates: CycleRates = {
    perMile: inMiles ? rate(totalWeight) : null,
    perHour: jobs.length > 0 && jobs.every(job => job.hours > 0) ? rate(sum(jobs.map(job => job.hours))) : null,
    perJob: rate(jobs.length),
  }

  return {
    cycle: {
      from: fillOf(from),
      to: fillOf(to),
      cost,
      fuelBack: totals.fuelBack,
      net: totals.net,
      gallons,
      pricePerGallon: gallons ? Math.round((cost / gallons) * 1000) / 1000 : null,
      tickets: tickets.length,
      earned: totals.earned,
      share: totals.share,
      grossShare: totals.grossShare,
      unpriced: false,
      topUp: null,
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
  if (hasMiles(job) && rates.perMile) {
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
 */
export function buildTankCycles(tickets: readonly TankTicket[], jobs: readonly TankJob[], open: boolean): TankResult {
  const sortedTickets = [...tickets].sort(byTime)
  const sortedJobs = [...jobs].sort(byTime)
  const fulls = sortedTickets.filter(t => t.fullTank)
  if (fulls.length === 0) return { cycles: [], before: [] }

  const closed: { cycle: TankCycle; rates: CycleRates }[] = []
  for (let i = 1; i < fulls.length; i++) {
    const from = fulls[i - 1]
    const to = fulls[i]
    closed.push(closedCycle(
      from,
      to,
      sortedTickets.filter(t => t.at > from.at && t.at <= to.at),
      sortedJobs.filter(job => job.at >= from.at && job.at < to.at),
    ))
  }
  const withRates = closed.filter(c => c.rates.perJob !== null)
  const cycles = closed.map(c => c.cycle)

  // Antes del primer llenado no se sabe cuánto había: se estima con el primer tanque
  const first = fulls[0]
  const before = withRates.length === 0 ? [] : sortedJobs
    .filter(job => job.at < first.at)
    .map(job => estimate(job, withRates[0].rates))
    .filter((fuel): fuel is JobFuel => fuel !== null)

  if (open) {
    const last = fulls[fulls.length - 1]
    const latest = withRates[withRates.length - 1]
    const openJobs = sortedJobs.filter(job => job.at >= last.at)
    const fuels = latest ? openJobs.map(job => estimate(job, latest.rates)).filter((fuel): fuel is JobFuel => fuel !== null) : []
    const cost = cents(sum(fuels.map(f => f.cost)))
    const totals = cycleTotals(cost, fuels, openJobs)
    const gallons = fuels.length > 0 && fuels.every(f => f.gallons !== null) ? Math.round(sum(fuels.map(f => f.gallons!)) * 100) / 100 : null
    const topUps = sortedTickets.filter(t => t.at > last.at)
    cycles.push({
      from: fillOf(last),
      to: null,
      cost,
      fuelBack: totals.fuelBack,
      net: totals.net,
      gallons,
      pricePerGallon: latest?.cycle.pricePerGallon ?? null,
      tickets: topUps.length,
      earned: totals.earned,
      share: fuels.length > 0 ? totals.share : null,
      grossShare: fuels.length > 0 ? totals.grossShare : null,
      unpriced: !latest,
      topUp: topUpOf(topUps),
      // Sin un tanque anterior no hay con qué estimar: se listan sin monto
      jobs: latest ? fuels : openJobs.map(job => ({ job, cost: 0, fuelBack: 0, net: 0, earned: job.earned, gallons: null, share: null, grossShare: null, basis: 'even' as const, estimated: true })),
    })
  }

  return { cycles, before }
}

/** "según las millas" */
export function basisLabel(basis: FuelBasis): string {
  if (basis === 'miles') return 'según las millas'
  if (basis === 'hours') return 'según el tiempo'
  return 'en partes iguales'
}
