// La auditoría del reporte de pago: antes de dar por buena una diferencia se
// comprueba que la hoja se leyó bien (dos lecturas que dicen lo mismo y cuentas
// que cuadran), que es el mismo trabajo y que lo anotado en la app es correcto.
// Lo que la app no puede comprobar sola lo confirma el usuario con la hoja
// delante. Sin Prisma: lo comparten el servidor y la app.

import { chargeKey, isBaseCharge, percentLabel } from './fare-share'
import { followsRate, paidByPart, round2, SAME_MONEY } from './job-pay'
import { faultText, minimumName, type DriveElsewhere, type PayFault } from './pay-faults'
import { differentVehicles, driveTimeInNote, gratuityOf, vehicleFromReport } from './pay-guide'
import { vehicleLabel } from './payment-jobs'
import {
  agreedRate, cashTipInReport, hourlyParts, isConsistent, paysDriveTime, tripTotal, unreadAmount,
  type Comparison, type HourlyMatch, type JobMatch, type PaymentMatch, type ReportLine, type ReportSheet, type ReportTrip,
} from './payroll-report'
import { formatDecimalHours, formatHM, formatHoursHM } from './display'
import { formatKeyShort, formatTime12 } from './report-format'
import { floridaShiftToUTC } from './utils'

const usd = (value: number) => `${value < 0 ? '−' : ''}$${Math.abs(value).toFixed(2)}`
/** Horas de la hoja en sus cuentas (decimal, con los minutos al lado si no son exactas) */
const sheetHours = formatDecimalHours
const same = (a: number, b: number) => Math.abs(a - b) < SAME_MONEY

// ── Dos lecturas de la misma hoja ─────────────────────────────────────────────

const lineText = (line: ReportLine) =>
  line.hours !== null && line.rate !== null ? `${sheetHours(line.hours)} × ${usd(line.rate)} = ${usd(line.amount)}` : usd(line.amount)

const sameNumbers = (a: ReportLine, b: ReportLine) =>
  a.amount === b.amount && a.hours === b.hours && a.rate === b.rate && (a.percent === b.percent || a.percent === null || b.percent === null)

/** "Grat" y "Std Grat": el mismo nombre leído más o menos completo */
function similarLabel(a: string, b: string): boolean {
  const [x, y] = [chargeKey(a), chargeKey(b)]
  return x.includes(y) || y.includes(x)
}

/** En qué líneas no coinciden las dos lecturas */
function lineDoubts(first: readonly ReportLine[], second: readonly ReportLine[]): string[] {
  const rest = [...second]
  const take = (test: (line: ReportLine) => boolean): ReportLine | null => {
    const index = rest.findIndex(test)
    return index < 0 ? null : rest.splice(index, 1)[0]
  }
  const doubts: string[] = []
  // Cada pasada se queda con las líneas que todavía no encuentran su pareja
  const left = first
    .filter(line => !take(other => other.section === line.section && sameNumbers(line, other) && similarLabel(line.label, other.label)))
    .filter(line => {
      const other = take(candidate => chargeKey(candidate.label) === chargeKey(line.label))
      if (!other) return true
      doubts.push(sameNumbers(line, other) ? `${line.label}: se leyó en dos columnas distintas` : `${line.label}: ${lineText(line)} o ${lineText(other)}`)
      return false
    })
    .filter(line => {
      const other = take(candidate => candidate.section === line.section && candidate.amount === line.amount)
      if (!other) return true
      doubts.push(`${usd(line.amount)}: ¿es ${line.label} o ${other.label}?`)
      return false
    })
  for (const line of [...left, ...rest]) doubts.push(`${line.label} ${usd(line.amount)}: solo salió en una de las dos lecturas`)
  return doubts
}

function fieldDoubt<T>(name: string, a: T | null, b: T | null, show: (value: T) => string): string[] {
  if (a === b) return []
  const text = (value: T | null) => (value === null ? 'no se lee' : show(value))
  return [`${name}: ${text(a)} o ${text(b)}`]
}

/** Un viaje leído dos veces: se queda la lectura que cuadra y se anota en qué no coinciden */
export function crossCheckTrip(first: ReportTrip, second: ReportTrip): ReportTrip {
  const kept = !isConsistent(first) && isConsistent(second) ? second : first
  return {
    ...kept,
    complete: first.complete && second.complete,
    readTwice: true,
    doubts: [
      ...fieldDoubt('Número', first.conf, second.conf, conf => conf),
      ...fieldDoubt('Fecha', first.date, second.date, formatKeyShort),
      ...fieldDoubt('Hora', first.time, second.time, time => time),
      ...fieldDoubt('Duración', first.durationHours, second.durationHours, sheetHours),
      ...fieldDoubt('Trip Total', first.printedTotal, second.printedTotal, usd),
      ...lineDoubts(first.lines, second.lines),
    ],
  }
}

/** Junta dos lecturas de la misma hoja. Si un número se leyó distinto, el viaje se reconoce por su día y su total */
export function crossCheckSheets(first: ReportSheet, second: ReportSheet): ReportSheet {
  const rest = [...second.trips]
  const take = (test: (trip: ReportTrip) => boolean): ReportTrip | null => {
    const index = rest.findIndex(test)
    return index < 0 ? null : rest.splice(index, 1)[0]
  }
  const alone = (trip: ReportTrip): ReportTrip => ({ ...trip, readTwice: true, doubts: ['Este trabajo solo salió en una de las dos lecturas'] })
  const byNumber = first.trips.map(trip => ({ trip, other: take(other => other.conf === trip.conf) }))
  const trips = byNumber.map(({ trip, other }) => {
    const pair = other ?? take(candidate => candidate.date === trip.date && candidate.time === trip.time && same(tripTotal(candidate), tripTotal(trip)))
    return pair ? crossCheckTrip(trip, pair) : alone(trip)
  })
  const all = [...trips, ...rest.map(alone)]
  const sum = round2(all.reduce((total, trip) => total + tripTotal(trip), 0))
  return {
    trips: all,
    unread: Math.max(first.unread, second.unread),
    period: first.period ?? second.period,
    total: first.total === null || (second.total !== null && same(second.total, sum)) ? second.total : first.total,
    totalTrips: first.totalTrips ?? second.totalTrips,
  }
}

/** Viajes que las dos primeras lecturas dejaron en duda: una tercera puede resolverlos */
export function needsThirdRead(sheet: ReportSheet): boolean {
  return sheet.trips.some(trip => trip.doubts.length > 0 || unreadAmount(trip) !== null)
}

/**
 * La tercera lectura decide los viajes en duda: si cuadra y dice lo mismo que una
 * de las otras dos, es esa, siempre que la otra no sumara. Si la otra también suma
 * y dice algo distinto, o la tercera no se parece a ninguna, se queda la duda para
 * que lo mires en la hoja.
 */
export function settleDoubts(merged: ReportSheet, reads: readonly [ReportSheet, ReportSheet], third: ReportSheet): ReportSheet {
  return {
    ...merged,
    trips: merged.trips.map(trip => {
      const again = third.trips.find(candidate => candidate.conf === trip.conf)
      if ((trip.doubts.length === 0 && unreadAmount(trip) === null) || !again || !isConsistent(again)) return trip
      const others = reads.flatMap(read => read.trips.filter(candidate => candidate.conf === trip.conf))
      const checked = others.map(other => ({ other, result: crossCheckTrip(again, other) }))
      const agreed = checked.find(({ result }) => result.doubts.length === 0)
      if (!agreed) return isConsistent(trip) ? trip : checked[0]?.result ?? trip
      const against = checked.find(({ other, result }) => result.doubts.length > 0 && isConsistent(other))
      return against ? { ...agreed.result, doubts: against.result.doubts } : agreed.result
    }),
  }
}

// ── La auditoría de un trabajo ────────────────────────────────────────────────

/** sheet: cómo se leyó la hoja · job: que sea el mismo trabajo · mine: lo anotado en la app */
export type AuditArea = 'sheet' | 'job' | 'mine'

export interface AuditCheck {
  area: AuditArea
  /** false: la app no lo puede dar por bueno sola */
  ok: boolean
  text: string
  /** Otro trabajo del reporte que hay que mirar para entenderlo (su Conf#) */
  see?: string
}

/** Lo que confirma el usuario: que los montos son los de la hoja y que lo suyo está bien */
export interface AuditConfirm {
  sheet: boolean
  mine: boolean
  /** La propina en cash es la misma que paga la compañía en el reporte (null: sin contestar) */
  sameTip: boolean | null
}

export const NOT_CONFIRMED: AuditConfirm = { sheet: false, mine: false, sameTip: null }

/** pending: falta que el usuario confirme · proven: pagaron de menos y está comprobado · ok: revisado */
export type AuditVerdict = 'pending' | 'proven' | 'ok'

export interface Audit {
  checks: AuditCheck[]
  /** Lo que hay que confirmar en este trabajo */
  needs: ('sheet' | 'mine')[]
  /** La propina en cash que puede ser la del reporte: hay que decir si es la misma */
  cashTip: number | null
  /**
   * Lo que falta (o sobra) para que las líneas sumen el Trip Total de la hoja. Hasta
   * corregirlo no se puede confirmar ni guardar: lo que no pagaron puede ser una
   * línea que no se leyó. null: suman
   */
  unread: number | null
  verdict: AuditVerdict
}

interface AuditInput {
  trip: ReportTrip
  job: JobMatch | null
  comparison: Comparison | null
  /** Lo eligió el usuario (no tenía este número) */
  linked: boolean
  /** Trabajos de la app con este número */
  repeated: number
  /** Otro trabajo de ese día en el que el reporte paga un driving time que no es suyo */
  driveElsewhere: DriveElsewhere | null
  confirmed: AuditConfirm
}

/** Lo que el chofer puede empezar antes o después de la hora de recogida */
const START_MARGIN_HOURS = 2
/** Un cuarto de hora entre lo anotado y lo que dice la hoja es normal */
const HOURS_MARGIN = 0.2501

function sheetChecks(trip: ReportTrip): AuditCheck[] {
  const checks: AuditCheck[] = []
  if (!trip.readTwice) checks.push({ area: 'sheet', ok: false, text: 'La hoja se leyó una sola vez' })
  else if (trip.doubts.length === 0) checks.push({ area: 'sheet', ok: true, text: 'Leída dos veces: las dos lecturas dicen lo mismo' })
  checks.push(...trip.doubts.map(text => ({ area: 'sheet' as const, ok: false, text })))

  const total = tripTotal(trip)
  if (isConsistent(trip)) checks.push({ area: 'sheet', ok: true, text: `Las líneas suman el Trip Total: ${usd(total)}` })
  else if (trip.printedTotal === null) checks.push({ area: 'sheet', ok: false, text: 'No se leyó el Trip Total' })
  else if (!same(total, trip.printedTotal)) checks.push({ area: 'sheet', ok: false, text: `Las líneas suman ${usd(total)} y el Trip Total de la hoja es ${usd(trip.printedTotal)}` })
  else checks.push({ area: 'sheet', ok: false, text: 'En la foto no se ve completo' })

  for (const line of trip.lines) {
    if (line.hours === null || line.rate === null) continue
    const product = round2(line.hours * line.rate)
    checks.push(same(product, line.amount)
      ? { area: 'sheet', ok: true, text: `La cuenta de la hoja está bien: ${lineText(line)}` }
      : { area: 'sheet', ok: false, text: `${sheetHours(line.hours)} × ${usd(line.rate)} son ${usd(product)} y la hoja dice ${usd(line.amount)}` })
  }
  return checks
}

function jobChecks({ trip, linked, repeated }: AuditInput, job: JobMatch): AuditCheck[] {
  const checks: AuditCheck[] = []
  if (linked) checks.push({ area: 'job', ok: false, text: `Lo elegiste tú: en la app ${job.jobNumber ? `tiene el número ${job.jobNumber}` : 'no tenía número'}` })
  else if (repeated > 1) checks.push({ area: 'job', ok: false, text: `Tienes ${repeated} trabajos con este número` })
  else checks.push({ area: 'job', ok: true, text: `Mismo número de trabajo: ${trip.conf}` })

  if (!trip.date) return [...checks, { area: 'job', ok: false, text: 'La hoja no dice el día' }]
  const mine = `${formatKeyShort(job.date)} · ${formatTime12(job.startTime)}`
  const start = trip.time ? floridaShiftToUTC(trip.date, trip.time, trip.time)?.start ?? null : null
  const near = start
    ? Math.abs(new Date(job.startTime).getTime() - start.getTime()) <= START_MARGIN_HOURS * 3600 * 1000
    : job.date === trip.date
  const sheet = `${formatKeyShort(trip.date)}${start ? ` · ${formatTime12(start)}` : ''}`
  checks.push(near
    ? { area: 'job', ok: true, text: sheet === mine ? `Mismo día y hora: ${mine}` : `Mismo día: la hoja dice ${sheet} y tú ${mine}` }
    : { area: 'job', ok: false, text: `No coincide la fecha o la hora: la hoja dice ${sheet} y tú ${mine}` })
  return checks
}

const DAY_MINUTES = 24 * 60
/** Llegar unos minutos antes no cambia lo que pagan */
const EARLY_MINUTES = 15

/** Empezaste antes de la hora de recogida de la hoja (por el reloj, aunque el día no coincida): puede que ese tiempo no lo paguen */
function earlyChecks(trip: ReportTrip, job: HourlyMatch): AuditCheck[] {
  const pickup = trip.date && trip.time ? floridaShiftToUTC(trip.date, trip.time, trip.time)?.start ?? null : null
  if (!pickup) return []
  const minutes = Math.round((pickup.getTime() - new Date(job.startTime).getTime()) / 60_000)
  const early = ((minutes % DAY_MINUTES) + DAY_MINUTES) % DAY_MINUTES
  if (early <= EARLY_MINUTES || early > START_MARGIN_HOURS * 60) return []
  return [{ area: 'mine', ok: false, text: `Empezaste ${early} min antes de la hora de recogida de la hoja (${formatTime12(pickup)}): puede que la compañía no pague ese tiempo` }]
}

/** Tu nota habla de driving time y la hoja no lo paga en este trabajo */
function noteChecks(trip: ReportTrip, job: JobMatch, driveElsewhere: DriveElsewhere | null): AuditCheck[] {
  if (job.mode !== 'hourly' || !driveTimeInNote(job.note) || paysDriveTime(trip)) return []
  const conf = driveElsewhere?.conf
  const where = conf ? `: ese día lo paga en el ${conf}` : ''
  return [{ area: 'mine', ok: false, text: `Tu nota habla de driving time y la hoja no lo paga en este trabajo${where}`, ...(conf ? { see: conf } : {}) }]
}

/** Las dudas que cambian lo acordado: el vehículo, unas horas que no salen en el total */
function faultChecks(trip: ReportTrip, job: JobMatch, { faults, status }: Comparison): AuditCheck[] {
  if (job.mode !== 'hourly') return []
  const checks: AuditCheck[] = []
  // Lo que cambia con el vehículo: la hora (si tiene una por vehículo) y la propina
  const depends = [(job.vehicleRates ?? []).length > 0 ? 'la hora' : null, job.gratuities.length > 0 ? 'la propina' : null].filter(Boolean)
  if (depends.length > 0 && differentVehicles(job.vehicle, trip.vehicle)) {
    const verb = depends.length > 1 ? 'dependen' : 'depende'
    checks.push({ area: 'mine', ok: false, text: `Tú anotaste ${vehicleLabel(job.vehicle)} y la hoja dice ${vehicleLabel(vehicleFromReport(trip.vehicle))}: ${depends.join(' y ')} ${verb} del vehículo` })
  }
  // Las horas de un pago de menos ya las revisa hourlyChecks
  const doubtful = (fault: PayFault) => !fault.sure && !(fault.kind === 'hours' && status === 'short')
  return [...checks, ...faults.filter(doubtful).map(fault => ({ area: 'mine' as const, ok: false, text: `${faultText(fault)}. ${fault.why ?? ''}`.trim() }))]
}

/** La hora y la propina de la hoja frente a lo acordado con la compañía */
function agreedChecks(trip: ReportTrip, job: HourlyMatch): AuditCheck[] {
  const checks: AuditCheck[] = []
  const paid = paidByPart(hourlyParts(trip.lines))
  const paidRate = paid.hours?.rate ?? null
  // La hora de su vehículo (o del de la hoja, si no anotaste cuál)
  const vehicle = job.vehicle ?? vehicleFromReport(trip.vehicle)
  const rate = agreedRate(job, trip)
  const rateName = vehicle && (job.vehicleRates ?? []).length > 0 ? `tu tarifa con ${vehicleLabel(vehicle)}` : 'tu tarifa'
  if (paidRate !== null && same(paidRate, rate)) checks.push({ area: 'mine', ok: true, text: `Misma tarifa: ${usd(rate)} la hora` })
  else if (paidRate !== null) {
    const end = paidRate < rate ? 'es menos de lo acordado' : 'es más de lo que tienes anotado'
    checks.push({ area: 'mine', ok: false, text: `La hoja paga la hora a ${usd(paidRate)} y ${rateName} es ${usd(rate)}: ${end}` })
  }
  const gratuity = gratuityOf(job.gratuities, vehicle)
  if (gratuity !== null) {
    const amount = paid.gratuity?.amount ?? 0
    const name = `Propina de ${vehicleLabel(vehicle)}`
    checks.push(amount >= gratuity - SAME_MONEY
      ? { area: 'mine', ok: true, text: `${name}: ${usd(gratuity)}, como está acordado` }
      : { area: 'mine', ok: false, text: `${name}: ${amount > 0 ? `pagaron ${usd(amount)}` : 'no la pagaron'} y son ${usd(gratuity)}` })
  }
  const paidHours = paid.hours?.hours ?? null
  const worked = round2((job.duration ?? 0) / 3600)
  if (job.minHours !== null && paidHours !== null && worked < job.minHours) {
    const name = minimumName(job.minHours)
    checks.push(paidHours >= job.minHours - SAME_MONEY
      ? { area: 'mine', ok: true, text: `${name}: trabajaste ${formatHM(job.duration ?? 0)} y pagaron ${formatHoursHM(paidHours)}, como está acordado` }
      : { area: 'mine', ok: false, text: `${name}: pagaron ${formatHoursHM(paidHours)}` })
  }
  return checks
}

/** Las horas anotadas: son la base de cualquier reclamo en Por Hora */
function hourlyChecks(trip: ReportTrip, job: HourlyMatch, short: boolean): AuditCheck[] {
  const checks: AuditCheck[] = []
  const hours = (job.duration ?? 0) / 3600
  const unpaidBreak = job.breakSeconds > 0 ? ` (ya sin ${formatHM(job.breakSeconds)} de descanso)` : ''
  const mine = formatHM(job.duration ?? 0)
  if (trip.durationHours === null) checks.push({ area: 'mine', ok: false, text: `Tienes ${mine}${unpaidBreak} y esta hoja no dice cuánto duró el viaje` })
  else if (Math.abs(hours - trip.durationHours) <= HOURS_MARGIN) checks.push({ area: 'mine', ok: true, text: `Tus horas, ${mine}, son las que la hoja dice que duró: ${sheetHours(trip.durationHours)}` })
  else checks.push({ area: 'mine', ok: false, text: `Tienes ${mine}${unpaidBreak} y la hoja dice que duró ${sheetHours(trip.durationHours)}: revisa tu hora de inicio y de fin` })

  if (short) checks.push(...earlyChecks(trip, job))

  if (!followsRate(job, job.rate)) checks.push({ area: 'mine', ok: false, text: 'Tu monto está puesto a mano: no sale de tus horas por tu tarifa' })
  if (job.correctionPending) checks.push({ area: 'mine', ok: false, text: 'Este trabajo tiene una corrección tuya sin resolver' })
  return checks
}

function paymentChecks(trip: ReportTrip, job: PaymentMatch): AuditCheck[] {
  if (job.charges.length === 0) return [{ area: 'mine', ok: false, text: 'No tienes la tarifa de este viaje: lo que esperabas está puesto a mano' }]
  const checks: AuditCheck[] = [{ area: 'mine', ok: true, text: 'Lo que esperabas sale de la tarifa que anotaste y de tus porcentajes' }]
  const paid = trip.lines.find(line => isBaseCharge(line.label) && line.percent !== null)
  const plan = job.plan.find(line => isBaseCharge(line.label))
  if (paid?.percent && plan && !same(paid.percent, plan.percent)) {
    checks.push({ area: 'mine', ok: false, text: `La hoja paga el ${percentLabel(paid.percent)} de la tarifa y tú tienes el ${percentLabel(plan.percent)}` })
  }
  return checks
}

/** Una línea que pagaron de menos y que otra de más tapa en el total */
function hiddenShortage(job: JobMatch, comparison: Comparison): AuditCheck[] {
  if (job.mode !== 'payment' || job.charges.length === 0 || comparison.claim > 0) return []
  return comparison.lines
    .filter(line => line.diff <= -SAME_MONEY)
    .map(line => ({ area: 'mine' as const, ok: false, text: `${line.name}: pagaron ${usd(Math.abs(line.diff))} menos, aunque en el total no se nota` }))
}

/**
 * Revisa un trabajo del reporte. Un pago de menos siempre espera a que el
 * usuario confirme la hoja y lo suyo, aunque todo lo demás esté bien: con eso
 * puede ir a reclamar.
 */
export function auditTrip(input: AuditInput): Audit {
  const { trip, job, comparison, confirmed } = input
  const unread = unreadAmount(trip)
  const checks = sheetChecks(trip)
  // Un pago de menos: en el total, o algo que no cumple lo acordado aunque el total no lo diga
  const short = comparison !== null && comparison.claim > 0
  if (job && comparison) checks.push(...jobChecks(input, job))
  // Con una línea sin leer no se dice qué falta: puede ser justo esa
  if (job && comparison && unread === null) {
    // Si cuadra no hay nada que reclamar: las horas no se discuten
    if (comparison.status !== 'match') checks.push(...(job.mode === 'hourly' ? hourlyChecks(trip, job, comparison.status === 'short') : paymentChecks(trip, job)))
    if (job.mode === 'hourly') checks.push(...agreedChecks(trip, job))
    checks.push(...faultChecks(trip, job, comparison), ...noteChecks(trip, job, input.driveElsewhere), ...hiddenShortage(job, comparison))
  }
  const cashTip = job?.mode === 'hourly' ? cashTipInReport(job, trip) : null
  const needs: Audit['needs'] = []
  if (short || checks.some(check => check.area === 'sheet' && !check.ok)) needs.push('sheet')
  if (short || checks.some(check => check.area !== 'sheet' && !check.ok)) needs.push('mine')
  let verdict: AuditVerdict = short ? 'proven' : 'ok'
  if (unread !== null || needs.some(need => !confirmed[need]) || (cashTip !== null && confirmed.sameTip === null)) verdict = 'pending'
  return { checks, needs, cashTip, unread, verdict }
}
