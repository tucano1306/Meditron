// El reporte de pago de la compañía (p. ej. "Detailed Driver Payroll Report"):
// cada viaje con su Conf# y lo que pagaron línea por línea. Aquí está cómo se
// entiende (si se paga por hora o por viaje), cómo se juntan las hojas, si el
// total impreso cuadra y la cuenta de cada trabajo: lo registrado frente a lo
// pagado. Sin Prisma: lo comparten el servidor y la app.

import { applyPlan, cleanJobNumber, fareExtraOf, isBaseCharge, isFuelCharge, isStopCharge, lineKey, percentLabel, type FareCharge, type PaidLine, type PlanLine } from './fare-share'
import { addExtras, driveTimeInNote, extrasOf, followGuide, guideExtras, missingExtras, missingGuarantee, vehicleFromReport, type PayExtraParts, type VehicleGratuity, type VehicleRate } from './pay-guide'
import { rateOf } from './companies'
import { payFaults, ROUNDING_HOURS, sureMissing, type DriveElsewhere, type PayFault } from './pay-faults'
import { formatDecimalHours, formatHoursHM, formatWorked } from './display'
import {
  entryTotal, extrasPay, followsRate, hourlyAmount, paidByPart, PART_TEXT, partDetail, payRows, registeredParts, round2, SAME_MONEY, sumParts,
  type JobPayLike, type PaidPart, type PartValue, type PayPart, type PayRow,
} from './job-pay'

export type JobMode = 'hourly' | 'payment'

/** En qué parte del reporte sale la línea */
export type LineSection = 'base' | 'charges' | 'trip_gratuity' | 'fixed_base' | 'overtime' | 'other'

export const LINE_SECTIONS: readonly LineSection[] = ['base', 'charges', 'trip_gratuity', 'fixed_base', 'overtime', 'other']

export interface ReportLine {
  section: LineSection
  label: string
  percent: number | null
  hours: number | null
  rate: number | null
  amount: number
}

export interface ReportTrip {
  conf: string
  /** YYYY-MM-DD */
  date: string | null
  /** HH:MM (24 h) */
  time: string | null
  /** "Duration" del viaje (no son las horas que pagan) */
  durationHours: number | null
  vehicle: string | null
  pickup: string | null
  dropoff: string | null
  lines: ReportLine[]
  /** "Trip Total" impreso */
  printedTotal: number | null
  /** Se ve completo en la foto (o ya lo revisó el usuario) */
  complete: boolean
  /** Viene de la tabla resumen (sin el detalle de cada línea) */
  summary: boolean
  /** La hoja se leyó dos veces y se compararon las lecturas */
  readTwice: boolean
  /** En qué no coincidieron las lecturas: hay que mirarlo en la hoja */
  doubts: string[]
}

/** Lo que se leyó de una hoja */
export interface ReportSheet {
  trips: ReportTrip[]
  /** Viajes que se ven sin su Conf# legible */
  unread: number
  period: { start: string; end: string } | null
  /** Total del reporte o de la semana impreso en la hoja ("Total Payroll", "Total Net Pay") */
  total: number | null
  totalTrips: number | null
  /** La foto guardada de esta hoja: respalda lo que se cobra con ella (pay-proof.ts) */
  proofId?: string
}

export const REPORT_LIMITS = {
  /** Fotos que se suben de una vez (hojas, o un trabajo por foto) */
  sheets: 40,
  trips: 120,
  lines: 25,
  label: 40,
  text: 200,
  amount: 100_000,
} as const

type Result<T> = { ok: true; value: T } | { ok: false; error: string }

const DATE = /^\d{4}-\d{2}-\d{2}$/
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/

const num = (value: unknown, min: number, max: number): number | null =>
  typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max ? value : null

const text = (value: unknown, max: number): string | null =>
  typeof value === 'string' ? value.replaceAll(/\s+/g, ' ').trim().slice(0, max).trim() || null : null

function parseLine(raw: unknown): ReportLine | null {
  const item = raw as Record<string, unknown> | null
  const label = text(item?.label, REPORT_LIMITS.label)
  const amount = num(item?.amount, -REPORT_LIMITS.amount, REPORT_LIMITS.amount)
  const section = LINE_SECTIONS.find(s => s === item?.section)
  if (!label || amount === null || !section) return null
  return {
    section,
    label,
    percent: num(item?.percent, 0, 100),
    hours: num(item?.hours, 0, 1000),
    rate: num(item?.rate, 0, 10_000),
    amount: round2(amount),
  }
}

/** Un viaje del reporte, revisado (llega de la IA o de la app) */
export function parseReportTrip(raw: unknown): Result<ReportTrip> {
  const item = raw as Record<string, unknown> | null
  const conf = cleanJobNumber(item?.conf)
  if (!conf) return { ok: false, error: 'Falta el número de un trabajo' }
  const rawLines = Array.isArray(item?.lines) ? item.lines : []
  if (rawLines.length > REPORT_LIMITS.lines) return { ok: false, error: `#${conf}: son demasiadas líneas` }
  const total = num(item?.printedTotal, -REPORT_LIMITS.amount, REPORT_LIMITS.amount)
  return {
    ok: true,
    value: {
      conf,
      date: typeof item?.date === 'string' && DATE.test(item.date) ? item.date : null,
      time: typeof item?.time === 'string' && TIME.test(item.time) ? item.time : null,
      durationHours: num(item?.durationHours, 0, 72),
      vehicle: text(item?.vehicle, 30),
      pickup: text(item?.pickup, REPORT_LIMITS.text),
      dropoff: text(item?.dropoff, REPORT_LIMITS.text),
      // Una columna en $0.00 no es un pago
      lines: rawLines.map(parseLine).filter((line): line is ReportLine => line !== null && line.amount !== 0),
      printedTotal: total === null ? null : round2(total),
      complete: item?.complete === true,
      summary: item?.summary === true,
      readTwice: false,
      doubts: [],
    },
  }
}

// ── Entender un viaje ─────────────────────────────────────────────────────────

export function tripTotal(trip: Pick<ReportTrip, 'lines'>): number {
  return sumParts(trip.lines)
}

/** Las líneas suman el total impreso y se ve completo: se leyó bien */
export function isConsistent(trip: ReportTrip): boolean {
  return trip.complete && trip.lines.length > 0 && trip.printedTotal !== null && Math.abs(tripTotal(trip) - trip.printedTotal) < SAME_MONEY
}

/**
 * Lo que falta (o sobra, en negativo) para que las líneas sumen el Trip Total
 * impreso: se leyó mal un monto o no se leyó una línea, y no se puede decir qué
 * pagaron ni qué no. null: suman, o la hoja no trae el total.
 */
export function unreadAmount(trip: Pick<ReportTrip, 'lines' | 'printedTotal'>): number | null {
  if (trip.printedTotal === null) return null
  const missing = round2(trip.printedTotal - tripTotal(trip))
  return Math.abs(missing) < SAME_MONEY ? null : missing
}

/** Lo que dice la hoja que pagaron en total: el Trip Total impreso, aunque falte leer una línea */
export function sheetTotal(trip: Pick<ReportTrip, 'lines' | 'printedTotal'>): number {
  return trip.printedTotal ?? tripTotal(trip)
}

/** Se paga por hora (Fixed Base Pay) o por viaje (% de la tarifa); null si no se puede saber */
export function modeOfTrip(trip: Pick<ReportTrip, 'lines'>): JobMode | null {
  const has = (section: LineSection) => trip.lines.some(line => line.section === section && line.amount > 0)
  if (has('base')) return 'payment'
  if (has('fixed_base') || has('overtime')) return 'hourly'
  return has('charges') ? 'payment' : null
}

const isGratuity = (label: string) => /grat|\btips?\b/i.test(label)
const isDriveTime = (label: string) => /\bdriv(e|ing)\b|\btravel time\b/i.test(label)

/** "3HRS DRIVE TIME", "2 hrs drive", "1.5h driving" → las horas */
function hoursInLabel(label: string): number | null {
  const match = /(\d+(?:[.,]\d+)?)\s*h(?:ou)?rs?\b|(\d+(?:[.,]\d+)?)\s*h\b/i.exec(label)
  const hours = match ? Number((match[1] ?? match[2]).replace(',', '.')) : Number.NaN
  return Number.isFinite(hours) && hours > 0 && hours <= 48 ? hours : null
}

function partOf(line: ReportLine): PayPart {
  if (line.section === 'fixed_base') return 'hours'
  if (line.section === 'overtime') return 'overtime'
  if (line.section === 'trip_gratuity' || isGratuity(line.label)) return 'gratuity'
  if (line.section === 'other' && isDriveTime(line.label)) return 'drive'
  return 'other'
}

/** Las líneas de un viaje que se paga por hora, por partes */
export function hourlyParts(lines: readonly ReportLine[]): PaidPart[] {
  return lines.map(line => {
    const part = partOf(line)
    const hours = line.hours ?? (part === 'drive' ? hoursInLabel(line.label) : null)
    return { part, label: line.label, hours, rate: line.rate ?? (part === 'drive' && hours ? round2(line.amount / hours) : null), amount: line.amount }
  })
}

/** La sección de la hoja de cada parte guardada: al repartirla otra vez da la misma parte */
const SECTION_OF: Readonly<Record<PayPart, LineSection>> = { hours: 'fixed_base', overtime: 'overtime', drive: 'other', gratuity: 'trip_gratuity', other: 'charges' }

/**
 * El viaje de la hoja rehecho con lo que se guardó al cotejarlo (lo pagado de
 * cada parte): con él se ve otra vez su revisión sin leer la foto. No trae lo
 * que no se guarda, como la hora de recogida o lo que duró según la hoja.
 */
export function savedTrip(conf: string, date: string, vehicle: string | null, parts: readonly PaidPart[]): ReportTrip {
  return {
    conf, date, time: null, durationHours: null, vehicle, pickup: null, dropoff: null,
    lines: parts.map(({ part, label, hours, rate, amount }) => ({ section: SECTION_OF[part], label, percent: null, hours, rate, amount })),
    printedTotal: sumParts(parts),
    complete: true, summary: false, readTwice: false, doubts: [],
  }
}

/** Las líneas de un viaje que paga un % de la tarifa, como las guarda Por Pago */
export function farePaidLines(lines: readonly ReportLine[]): PaidLine[] {
  return lines.map(({ label, percent, amount }) => ({ label, percent, amount }))
}

// ── Juntar las hojas ──────────────────────────────────────────────────────────

/** El mismo viaje en dos hojas: primero el que cuadra, luego el detallado, el que se leyó sin dudas y el de más líneas */
function better(a: ReportTrip, b: ReportTrip): ReportTrip {
  if (isConsistent(a) !== isConsistent(b)) return isConsistent(a) ? a : b
  if (a.summary !== b.summary) return a.summary ? b : a
  if (a.doubts.length !== b.doubts.length) return a.doubts.length < b.doubts.length ? a : b
  return b.lines.length > a.lines.length ? b : a
}

/** Los viajes de todas las hojas, uno por Conf#, del más nuevo al más viejo */
export function mergeTrips(sheets: readonly ReportSheet[]): ReportTrip[] {
  const byConf = new Map<string, ReportTrip>()
  for (const trip of sheets.flatMap(sheet => sheet.trips)) {
    const seen = byConf.get(trip.conf)
    if (!seen) {
      byConf.set(trip.conf, trip)
      continue
    }
    const kept = better(seen, trip)
    const other = kept === seen ? trip : seen
    byConf.set(trip.conf, {
      ...kept,
      date: kept.date ?? other.date,
      time: kept.time ?? other.time,
      durationHours: kept.durationHours ?? other.durationHours,
      vehicle: kept.vehicle ?? other.vehicle,
      pickup: kept.pickup ?? other.pickup,
      dropoff: kept.dropoff ?? other.dropoff,
      // Dos hojas con montos distintos para el mismo trabajo: una está mal
      doubts: Math.abs(tripTotal(kept) - tripTotal(other)) < SAME_MONEY ? kept.doubts : [...kept.doubts, `En otra hoja este trabajo sale con $${tripTotal(other).toFixed(2)}`],
    })
  }
  return [...byConf.values()].sort((a, b) => `${b.date ?? ''} ${b.time ?? ''}`.localeCompare(`${a.date ?? ''} ${a.time ?? ''}`))
}

export interface ReportControl {
  period: { start: string; end: string } | null
  /** Lo impreso en la hoja */
  printed: number
  printedTrips: number | null
  /** Lo que suman los viajes leídos de esas fechas */
  read: number
  readTrips: number
  ok: boolean
}

/**
 * Los totales impresos en las hojas frente a lo que suman los viajes leídos:
 * si no cuadran, falta una hoja o algo se leyó mal. Un total sin fechas (la
 * última hoja) se busca entre los totales de las semanas o en la suma de todo.
 */
export function reportControls(sheets: readonly ReportSheet[], trips: readonly ReportTrip[]): ReportControl[] {
  const controls: ReportControl[] = []
  const seen = new Set<string>()
  const sumOf = (list: readonly ReportTrip[]) => round2(list.reduce((sum, trip) => sum + tripTotal(trip), 0))
  const near = (a: number, b: number) => Math.abs(a - b) < SAME_MONEY

  for (const { period, total, totalTrips } of sheets) {
    if (total === null || !period) continue
    const key = `${period.start}|${period.end}|${total}`
    if (seen.has(key)) continue
    seen.add(key)
    const inside = trips.filter(trip => trip.date !== null && trip.date >= period.start && trip.date <= period.end)
    const read = sumOf(inside)
    controls.push({ period, printed: total, printedTrips: totalTrips, read, readTrips: inside.length, ok: near(read, total) })
  }
  for (const { period, total, totalTrips } of sheets) {
    if (total === null || period || controls.some(control => near(control.printed, total))) continue
    const read = sumOf(trips)
    controls.push({ period: null, printed: total, printedTrips: totalTrips, read, readTrips: trips.length, ok: near(read, total) })
  }
  return controls
}

// ── El trabajo en la app ──────────────────────────────────────────────────────

interface MatchBase {
  id: string
  /** YYYY-MM-DD */
  date: string
  startTime: string
  jobNumber: string | null
  company: { id: string | null; name: string; color: string }
  /** Ya se había guardado lo que pagaron según un reporte */
  reconciled: boolean
  /** Lo que ya tenías anotado que pagaron (null: nada) */
  paidBefore: number | null
  /** Tu nota del trabajo */
  note: string | null
}

export interface HourlyMatch extends MatchBase, JobPayLike {
  mode: 'hourly'
  /** La hora acordada con su vehículo (sin vehículo, la general) */
  rate: number
  /** La hora según el vehículo (vacío: la misma con todos): sin vehículo en el trabajo, vale la del de la hoja */
  vehicleRates: VehicleRate[]
  /** El monto lo calcula la app con su overtime (no se ajusta a mano) */
  overtime: boolean
  endTime: string | null
  /** Descanso sin pago ya descontado de la duración */
  breakSeconds: number
  correctionPending: boolean
  /** Propina en cash (aparte de lo que paga la compañía) */
  tip: number
  vehicle: string | null
  /** La compañía paga con desglose: se le aplica lo acordado (propina del vehículo, driving time de tu nota y horas garantizadas) */
  guided: boolean
  gratuities: VehicleGratuity[]
  minHours: number | null
}

/** Lo que hace falta de un trabajo para ponerle lo acordado con la compañía */
export type AgreedJob = JobPayLike & Pick<HourlyMatch, 'rate' | 'vehicleRates' | 'overtime' | 'reconciled' | 'vehicle' | 'note' | 'guided' | 'gratuities' | 'minHours'>

export interface PaymentMatch extends MatchBase {
  mode: 'payment'
  /** La compañía paga un % de cada viaje: lo pagado se guarda en el trabajo */
  fareShare: boolean
  /** Lo que esperabas que te pagaran (con tolls y parking, sin la propina en cash) */
  registered: number
  charges: FareCharge[]
  plan: PlanLine[]
  /** Parking garantizado de la compañía con que se calculó lo esperado (null: sin él) */
  parkingFloor: number | null
}

export type JobMatch = HourlyMatch | PaymentMatch

/** Un trabajo de esas semanas, por cobrar, que no sale en las hojas */
export interface AbsentJob {
  mode: JobMode
  id: string
  date: string
  startTime: string
  jobNumber: string | null
  company: { name: string; color: string }
  amount: number
}

// ── La cuenta de un trabajo ───────────────────────────────────────────────────

/** match: igual · rounding: redondeo de horas · missing: pagaron algo que no tenías anotado · short/over: menos/más */
export type CompareStatus = 'match' | 'rounding' | 'missing' | 'short' | 'over'

export interface CompareLine {
  key: string
  /** Como se llama en el reporte */
  name: string
  /** Qué es, en palabras sencillas (con sus horas si las hay) */
  help: string
  mine: number | null
  paid: number | null
  diff: number
  /** Las horas traen las garantizadas: lo trabajado y lo que pone la compañía */
  guarantee?: PartValue['guarantee']
}

/** Lo que falta anotar en un trabajo Por Hora según el reporte */
export interface PayFill extends PayExtraParts {
  calculatedAmount: number
}

export interface Comparison {
  status: CompareStatus
  registered: number
  paid: number
  /** pagado − registrado */
  diff: number
  /** Lo que queda de diferencia con los extras que faltaban ya anotados: lo que de verdad falta o sobra */
  gap: number
  lines: CompareLine[]
  /** Por qué no cuadra, en frases cortas */
  reasons: string[]
  fill: PayFill | null
  /** Lo que no cumple lo acordado con la compañía (la hora, la propina, el driving time) */
  faults: PayFault[]
  /** Lo que pagaron de menos y se puede pedir que revisen; 0: nada */
  claim: number
}

const usd = (value: number) => `$${Math.abs(value).toFixed(2)}`
const same = (a: number, b: number) => Math.abs(a - b) < SAME_MONEY

/** Los trabajos cortos se pagan con un mínimo de horas cerradas (5.00 h) */
const isMinimum = (mineHours: number, paidHours: number) => paidHours >= 2 && Number.isInteger(paidHours) && paidHours - mineHours > 0.5

/**
 * El driving time y la propina que pagaron y no tenías anotados. Si el total
 * lo pusiste a mano, puede que ya los traiga dentro: se queda lo que más se
 * acerca a lo pagado.
 */
export function fillFrom(entry: JobPayLike, rate: number, parts: readonly PaidPart[]): PayFill | null {
  const paid = paidByPart(parts)
  const drivePay = (entry.drivePay ?? 0) > 0 ? entry.drivePay ?? 0 : Math.max(0, paid.drive?.amount ?? 0)
  const gratuity = (entry.gratuity ?? 0) > 0 ? entry.gratuity ?? 0 : Math.max(0, paid.gratuity?.amount ?? 0)
  const added = round2(drivePay + gratuity - (entry.drivePay ?? 0) - (entry.gratuity ?? 0))
  if (added <= 0) return null
  const driveHours = (entry.driveHours ?? 0) > 0 ? entry.driveHours ?? 0 : paid.drive?.hours ?? 0
  const current = entryTotal(entry, rate)
  const total = sumParts(parts)
  const inside = !followsRate(entry, rate) && current >= drivePay + gratuity && Math.abs(total - current) < Math.abs(total - current - added)
  return { driveHours, drivePay: round2(drivePay), gratuity: round2(gratuity), guaranteePay: entry.guaranteePay ?? null, calculatedAmount: round2(inside ? current : current + added) }
}

/** Una parte del pago por hora, lista para mostrarla como en el reporte */
export function hourlyLine(row: PayRow): CompareLine {
  const text = PART_TEXT[row.part]
  const mine = partDetail(row.mine)
  const paid = partDetail(row.paid)
  const detail = mine && paid && mine !== paid ? `${mine} · pagaron ${paid}` : mine ?? paid
  return {
    key: row.part,
    name: text.name,
    help: detail && row.part !== 'gratuity' ? detail : text.help,
    mine: row.mine?.amount ?? null,
    paid: row.paid?.amount ?? null,
    diff: row.diff ?? 0,
    ...(row.mine?.guarantee ? { guarantee: row.mine.guarantee } : {}),
  }
}

function hourlyReason(row: PayRow, followed: boolean): string | null {
  const diff = row.diff ?? 0
  if (Math.abs(diff) < SAME_MONEY) return null
  const mine = row.mine?.amount ?? 0
  const paid = row.paid?.amount ?? 0
  const sign = `${diff > 0 ? '+' : '−'}${usd(diff)}`
  switch (row.part) {
    case 'hours': {
      const myHours = row.mine?.hours ?? null
      const paidHours = row.paid?.hours ?? null
      if (paid === 0) return `No te pagaron las horas del trabajo (${usd(mine)})`
      const myRate = row.mine?.rate ?? null
      const paidRate = row.paid?.rate ?? null
      const otherRate = followed && myRate !== null && paidRate !== null && !same(myRate, paidRate)
      if (myHours !== null && paidHours !== null && !same(myHours, paidHours)) {
        const minimum = isMinimum(myHours, paidHours) ? `: parece su mínimo de ${paidHours} horas` : ''
        const rateNote = otherRate ? `. La hora fue a ${usd(paidRate)} y tu tarifa es ${usd(myRate)}` : ''
        const mineText = row.mine?.seconds === undefined ? formatHoursHM(myHours) : formatWorked(row.mine.seconds)
        return `Te pagaron ${formatHoursHM(paidHours)} y tienes ${mineText} (${sign})${minimum}${rateNote}`
      }
      if (otherRate) return `Te pagaron la hora a ${usd(paidRate)} y tu tarifa es ${usd(myRate)} (${sign})`
      return `Por las horas tienes ${usd(mine)} y pagaron ${usd(paid)} (${sign})`
    }
    case 'drive':
      if (mine === 0) return `Te pagaron ${usd(paid)} de driving time que no tenías anotado`
      return paid === 0 ? `No te pagaron el driving time (${usd(mine)})` : `Driving time: tienes ${usd(mine)} y pagaron ${usd(paid)} (${sign})`
    case 'gratuity':
      if (mine === 0) return `Te pagaron ${usd(paid)} de propina que no tenías anotada`
      return paid === 0 ? `No te pagaron la propina (${usd(mine)})` : `Propina: tienes ${usd(mine)} y pagaron ${usd(paid)} (${sign})`
    case 'overtime':
      return `Horas extra en el reporte: ${usd(paid)}`
    default:
      return diff > 0 ? `Otros pagos en el reporte: ${usd(paid)}` : `Te descontaron ${usd(paid)}`
  }
}

/**
 * La cuenta de un trabajo Por Hora frente a lo que dice el reporte. `explained`:
 * partes que ya explican las fallas, para no repetir la razón.
 */
export function compareHourly(entry: JobPayLike, rate: number, lines: readonly ReportLine[], explained: ReadonlySet<PayPart> = new Set()): Comparison {
  const parts = hourlyParts(lines)
  const registered = round2(entryTotal(entry, rate))
  const paid = sumParts(parts)
  const diff = round2(paid - registered)
  const fill = fillFrom(entry, rate, parts)
  const rows = payRows(entry, rate, parts)
  // Con lo que falta anotar puesto, ¿cuadra o queda solo el redondeo de las horas?
  const after = fill ? round2(paid - fill.calculatedAmount) : diff
  const base = { registered, paid, diff, gap: after, fill, lines: rows.map(hourlyLine), faults: [], claim: 0 }
  const onlyHours = Math.abs(after) <= ROUNDING_HOURS * rate && rows.every(row => row.part === 'hours' || same(row.diff ?? 0, 0) || (fill && (row.part === 'drive' || row.part === 'gratuity')))
  // El mismo total no basta: una propina sin anotar puede tapar horas que no pagaron
  if (same(paid, registered) && (!fill || same(after, 0) || onlyHours)) return { ...base, gap: 0, status: 'match', reasons: [] }

  const followed = followsRate(entry, rate)
  const reasons = rows.filter(row => !explained.has(row.part)).map(row => hourlyReason(row, followed)).filter((reason): reason is string => reason !== null)
  let status: CompareStatus = after < 0 ? 'short' : 'over'
  if (fill && (same(after, 0) || onlyHours)) status = 'missing'
  else if (!fill && onlyHours) status = 'rounding'
  if (onlyHours && !same(after, 0)) reasons.push('Esa diferencia en las horas es el redondeo de la compañía')
  return { ...base, status, reasons, claim: status === 'short' ? -after : 0 }
}

function fareHelp(label: string, percent: number | null): string {
  if (isBaseCharge(label)) return percent === null ? 'Tarifa del viaje' : `Tarifa del viaje · ${percentLabel(percent)}`
  if (isStopCharge(label)) return percent === null ? 'Paradas de más del viaje' : `Paradas de más del viaje · ${percentLabel(percent)}`
  if (fareExtraOf(label) !== null) return 'Gasto que te devuelven'
  if (isFuelCharge(label)) return 'Para la gasolina'
  if (isGratuity(label)) return 'Propina de la tarifa'
  return 'Otros pagos o descuentos'
}

/** El orden del reporte: tarifa base (con los Extra Stops), cargos y propina */
function fareOrder(label: string): number {
  if (isBaseCharge(label) || isStopCharge(label)) return 0
  return isGratuity(label) ? 2 : 1
}

/**
 * Lo que te tocaba de cada línea frente a lo que pagaron, en el orden del
 * reporte (con `parkingFloor`, el parking garantizado de la compañía)
 */
export function fareCompareLines(charges: readonly FareCharge[], plan: readonly PlanLine[], paid: readonly PaidLine[], parkingFloor?: number | null): CompareLine[] {
  const lines = new Map<string, CompareLine>()
  for (const share of applyPlan(charges, plan, parkingFloor).lines) {
    const key = lineKey(share.label)
    const seen = lines.get(key)
    if (seen) seen.mine = round2((seen.mine ?? 0) + share.share)
    else lines.set(key, { key, name: share.label, help: fareHelp(share.label, share.percent), mine: share.share, paid: null, diff: 0 })
  }
  for (const line of paid) {
    const key = lineKey(line.label)
    const seen = lines.get(key)
    if (seen) seen.paid = round2((seen.paid ?? 0) + line.amount)
    else lines.set(key, { key, name: line.label, help: fareHelp(line.label, line.percent), mine: null, paid: line.amount, diff: 0 })
  }
  return [...lines.values()]
    .map(line => ({ ...line, diff: round2((line.paid ?? 0) - (line.mine ?? 0)) }))
    .sort((a, b) => fareOrder(a.name) - fareOrder(b.name))
}

/** La cuenta de un trabajo Por Pago frente a lo que dice el reporte */
export function comparePayment(job: Pick<PaymentMatch, 'registered' | 'charges' | 'plan' | 'parkingFloor'>, lines: readonly ReportLine[]): Comparison {
  const paidLines = farePaidLines(lines)
  const paid = sumParts(paidLines)
  const diff = round2(paid - job.registered)
  const compared = fareCompareLines(job.charges, job.plan, paidLines, job.parkingFloor)
  const known = job.charges.length > 0
  const reasons: string[] = []
  if (!same(diff, 0)) {
    if (known) {
      for (const line of compared) {
        if (same(line.diff, 0)) continue
        if (line.mine === null) reasons.push(`${line.name}: te pagaron ${usd(line.paid ?? 0)} que no esperabas`)
        else if (line.paid === null) reasons.push(`${line.name}: no te lo pagaron (${usd(line.mine)})`)
        else reasons.push(`${line.name}: esperabas ${usd(line.mine)} y pagaron ${usd(line.paid)}`)
      }
    } else {
      reasons.push(`Tienes anotado ${usd(job.registered)} y pagaron ${usd(paid)}`)
    }
  }
  let status: CompareStatus = 'match'
  if (!same(diff, 0)) status = diff < 0 ? 'short' : 'over'
  return { status, registered: job.registered, paid, diff, gap: diff, lines: compared, reasons, fill: null, faults: [], claim: status === 'short' ? -diff : 0 }
}

/** La hora acordada con ese vehículo: el del trabajo o, si no tiene, el de la hoja */
const rateWith = (job: Pick<AgreedJob, 'rate' | 'vehicleRates'>, vehicle: string | null): number =>
  rateOf({ hourlyRate: job.rate, vehicleRates: job.vehicleRates }, vehicle)

/** La hora con la que se cuenta el trabajo frente a esa hoja: la de su vehículo o, si no tiene, la del de la hoja */
export function agreedRate(job: Pick<AgreedJob, 'rate' | 'vehicleRates' | 'vehicle'>, trip: Pick<ReportTrip, 'vehicle'>): number {
  return job.vehicle ? job.rate : rateWith(job, vehicleFromReport(trip.vehicle))
}

/** El driving time de tu nota es el que la hoja paga ese día en otro trabajo */
export function driveMoved(job: JobMatch, trip: Pick<ReportTrip, 'lines' | 'vehicle'>, elsewhere: DriveElsewhere | null): boolean {
  if (job.mode !== 'hourly' || !elsewhere || paysDriveTime(trip)) return false
  const due = round2((driveTimeInNote(job.note)?.hours ?? 0) * agreedRate(job, trip))
  return due > 0 && elsewhere.amount >= due - SAME_MONEY
}

/**
 * El trabajo no tiene vehículo y la hoja dice cuál fue: vale la hora de ese
 * vehículo. Lo que seguía la tarifa (las horas y el driving time y la garantía
 * que puso la app) pasa a esa hora; lo puesto a mano se respeta.
 */
export function atVehicleRate<T extends AgreedJob>(job: T, vehicle: string | null): T {
  const rate = job.vehicle ? job.rate : rateWith(job, vehicle)
  if (same(rate, job.rate)) return job
  if (job.overtime || !followsRate(job, job.rate)) return { ...job, rate }
  const guide = (hourly: number) => guideExtras({ rate: hourly, gratuities: job.gratuities, minHours: job.minHours }, { vehicle, note: job.note, seconds: job.duration })
  const extras = job.guided ? followGuide(extrasOf(job), guide(job.rate), guide(rate)) : extrasOf(job)
  return { ...job, ...extras, rate, calculatedAmount: round2(hourlyAmount(job.duration, rate, extras)) }
}

/**
 * Tu trabajo con lo acordado puesto: la hora y la propina de ese vehículo y el
 * driving time de tu nota, si todavía no los tenía. Es con lo que se compara la
 * hoja. Su `rate` es la hora con la que se cuenta.
 */
export function expectedJob<T extends AgreedJob>(job: T, trip: Pick<ReportTrip, 'vehicle'>, moved: boolean): T {
  const vehicle = job.vehicle ?? vehicleFromReport(trip.vehicle)
  const agreed = atVehicleRate(job, vehicle)
  if (!agreed.guided) return { ...agreed, vehicle }
  const guide = { rate: agreed.rate, gratuities: agreed.gratuities, minHours: agreed.minHours }
  const change = (extras: PayExtraParts): T => ({
    ...agreed, vehicle, ...extras, calculatedAmount: round2(entryTotal(agreed, agreed.rate) + extrasPay(extras) - extrasPay(agreed)),
  })
  // Ya cotejado: solo le puede faltar la garantía de horas, si es de antes de que la app la sumara
  if (agreed.reconciled) {
    const guaranteePay = missingGuarantee(agreed, guide, agreed.overtime)
    return guaranteePay ? change({ ...extrasOf(agreed), guaranteePay }) : { ...agreed, vehicle }
  }
  const seconds = agreed.duration
  const own = guideExtras(guide, { vehicle: agreed.vehicle, note: agreed.note, seconds })
  // Lo había puesto la app con tu nota y la hoja lo paga en otro trabajo: aquí no se espera
  const base = moved && same(agreed.drivePay ?? 0, own.drivePay) ? change({ ...extrasOf(agreed), driveHours: 0, drivePay: 0 }) : { ...agreed, vehicle }
  const missing = missingExtras(base, guide, { vehicle, note: moved ? null : agreed.note, seconds }, agreed.overtime)
  return missing ? change(addExtras(base, missing)) : base
}

/**
 * Tu trabajo como queda al guardar la revisión: con lo acordado y con lo que
 * pagó la hoja y no tenías anotado. Es lo que se ve al abrirlo desde la revisión.
 */
export function filledJob<T extends AgreedJob>(job: T, trip: Pick<ReportTrip, 'vehicle' | 'lines'>, moved: boolean): T {
  const expected = expectedJob(job, trip, moved)
  const fill = fillFrom(expected, expected.rate, hourlyParts(trip.lines))
  return fill ? { ...expected, ...fill } : expected
}

/** Cuánto se puede pedir: lo que suman las fallas o, si falta algo más que el redondeo de las horas, toda la diferencia */
function claimOf({ status, gap }: Comparison, faults: readonly PayFault[], rate: number): number {
  const short = status === 'short' ? -gap : 0
  const hours = short > 0 ? faults.find(fault => fault.kind === 'hours')?.missing ?? 0 : 0
  const listed = round2(sureMissing(faults) + hours)
  return listed > 0 && short - listed <= ROUNDING_HOURS * rate ? listed : Math.max(short, listed)
}

export function compareTrip(trip: Pick<ReportTrip, 'lines' | 'durationHours' | 'vehicle'>, job: JobMatch, elsewhere: DriveElsewhere | null = null): Comparison {
  if (job.mode === 'payment') return comparePayment(job, trip.lines)
  const expected = expectedJob(job, trip, driveMoved(job, trip, elsewhere))
  const { rate } = expected
  const parts = hourlyParts(trip.lines)
  const faults = payFaults({
    rate, gratuities: job.gratuities, minHours: job.minHours, vehicle: expected.vehicle, note: job.guided ? job.note : null,
    driveHours: expected.driveHours ?? 0, seconds: job.duration, parts, driveElsewhere: elsewhere,
  })
  const paidHours = paidByPart(parts).hours?.hours ?? null
  // Con las mismas horas (contando las garantizadas), lo único distinto de esa línea es el precio de la hora
  const myHours = registeredParts(expected, rate).hours?.hours ?? null
  const sameHours = paidHours !== null && myHours !== null && same(myHours, paidHours)
  const onlyMinimum = job.minHours !== null && myHours !== null && myHours <= job.minHours + SAME_MONEY
  const explained = new Set<PayPart>(faults.flatMap(({ kind }): PayPart[] => {
    if (kind === 'gratuity' || kind === 'drive') return [kind]
    return (kind === 'rate' && sameHours) || (kind === 'minimum' && onlyMinimum) ? ['hours'] : []
  }))
  const compared = compareHourly(expected, rate, trip.lines, explained)
  const comparison: Comparison = { ...compared, faults, claim: claimOf(compared, faults, rate) }
  // Pagaron menos horas de las que el propio reporte dice que duró el viaje
  if (comparison.status === 'short' && paidHours !== null && trip.durationHours !== null && trip.durationHours - paidHours > ROUNDING_HOURS) {
    comparison.reasons.push(`El mismo reporte dice que el viaje duró ${formatDecimalHours(trip.durationHours)}`)
  }
  return comparison
}

/** El reporte paga driving time en este viaje */
export function paysDriveTime(trip: Pick<ReportTrip, 'lines'>): boolean {
  return hourlyParts(trip.lines).some(part => part.part === 'drive' && part.amount > 0)
}

/**
 * La propina en cash que parece ser la que paga la compañía en el reporte: el
 * mismo monto que la de la hoja. Sin sacarla del cash
 * quedaría contada dos veces. null: no hay duda.
 */
export function cashTipInReport(job: Pick<HourlyMatch, 'tip' | 'gratuity' | 'reconciled'>, trip: Pick<ReportTrip, 'lines'>): number | null {
  // Ya cotejado con las dos anotadas: se contestó entonces
  if (job.tip <= 0 || (job.reconciled && (job.gratuity ?? 0) > 0)) return null
  return same(job.tip, paidByPart(hourlyParts(trip.lines)).gratuity?.amount ?? 0) ? job.tip : null
}

/** Lo que ya estaba guardado es lo mismo que dice el reporte */
export function alreadySaved(job: JobMatch, paid: number): boolean {
  return job.reconciled && job.paidBefore !== null && same(job.paidBefore, paid)
}

/** Un viaje que no tienes en la app: solo lo que dice el reporte */
export function reportOnlyLines(trip: Pick<ReportTrip, 'lines'>, mode: JobMode): CompareLine[] {
  if (mode === 'payment') return fareCompareLines([], [], farePaidLines(trip.lines))
  const parts = hourlyParts(trip.lines)
  return payRows({ duration: null, calculatedAmount: 0 }, 0, parts)
    .filter(row => row.paid)
    .map(row => hourlyLine({ ...row, mine: null }))
}
