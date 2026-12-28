// Lee con IA la captura del trabajo que manda el despacho ("Job Details": hora,
// número, recogida, destino y la tarifa línea por línea) y el reporte de pago
// del chofer ("Driver Payroll Report": cada viaje con su Conf#, sus líneas con
// porcentaje y el total). Solo servidor.

import { cleanJobNumber as readJobNumber, FARE_LIMITS, round2, sumAmounts, type FareCharge, type PaidLine } from './fare-share'
import { TRIP_PLACE_MAX } from './input'
import {
  nullable, readDateKey, readImagesAsJson, readNumber, readText, readTime,
  type VisionFailure, type VisionImage,
} from './ai-vision'

const TEXT_MAX = FARE_LIMITS.text

// ── Captura del trabajo ───────────────────────────────────────────────────────

export interface JobReading {
  jobNumber: string | null
  /** YYYY-MM-DD */
  date: string | null
  /** HH:MM (24 h) */
  start: string | null
  end: string | null
  passenger: string | null
  pickup: string | null
  dropoff: string | null
  requirements: string | null
  charges: FareCharge[]
  collect: boolean | null
  billing: string | null
  account: string | null
  serviceType: string | null
  vehicle: string | null
}

const JOB_SYSTEM = `You read screenshots of the "Job Details" screen of a limousine/chauffeur dispatch app that a driver receives for each trip. One job can be split across several screenshots (the top and the bottom of the same screen): combine them into a single job.

Return:
- job_number: the job or confirmation number, digits and letters only ("#263249" is "263249").
- date: the pickup date as YYYY-MM-DD ("Wednesday, 4 Nov 2026" is "2026-11-04").
- start_time and end_time: the time range at the top in 24-hour HH:MM ("01:00 PM - 02:26 PM" is "13:00" and "14:26"). end_time is null if only one time is written.
- passenger: the passenger name or initials exactly as written.
- pickup and dropoff: the PU and DO stops. Join the place line and the city line with ", " ("Kaufman and Rossman, Miami, FL 33133 US"). Leave out masked parts written as asterisks. Include flight details only if they are part of the stop name.
- requirements: the notes to the driver, exactly as written; null if it says there are no additional requirements.
- charges: every line of the PAYMENT section in the order shown, with its label exactly as written and its amount as a plain number without currency ("US$176.00" is 176). Some trips have an "Extra Stops" line (sometimes with the number of stops): it is a line like the others, keep it with its own amount. Do not include the Total line. Never compute, round or invent an amount.
- collect: true if Collect is Yes, false if No, null if not shown.
- billing_method: the Method value as written ("Credit Card", "Direct Bill/Invoice").
- account: the Company value in the additional info, if shown.
- service_type and vehicle: as written.

Use null for anything that is not visible. If the screenshots do not show a dispatch job, set is_job to false.`

const JOB_SCHEMA = {
  type: 'object',
  properties: {
    is_job: { type: 'boolean' },
    job_number: nullable('string'),
    date: nullable('string'),
    start_time: nullable('string'),
    end_time: nullable('string'),
    passenger: nullable('string'),
    pickup: nullable('string'),
    dropoff: nullable('string'),
    requirements: nullable('string'),
    charges: {
      type: 'array',
      items: {
        type: 'object',
        properties: { label: { type: 'string' }, amount: { type: 'number' } },
        required: ['label', 'amount'],
        additionalProperties: false,
      },
    },
    collect: nullable('boolean'),
    billing_method: nullable('string'),
    account: nullable('string'),
    service_type: nullable('string'),
    vehicle: nullable('string'),
  },
  required: [
    'is_job', 'job_number', 'date', 'start_time', 'end_time', 'passenger', 'pickup', 'dropoff', 'requirements',
    'charges', 'collect', 'billing_method', 'account', 'service_type', 'vehicle',
  ],
  additionalProperties: false,
}

function readCharges(value: unknown): FareCharge[] {
  if (!Array.isArray(value)) return []
  const charges: FareCharge[] = []
  for (const raw of value.slice(0, FARE_LIMITS.lines)) {
    const item = raw as Record<string, unknown> | null
    const label = readText(item?.label, FARE_LIMITS.label)
    const amount = readNumber(item?.amount, -FARE_LIMITS.amount, FARE_LIMITS.amount)
    if (label && amount !== null) charges.push({ label, amount: round2(amount) })
  }
  return charges
}

export type JobReadResult = { ok: true; reading: JobReading } | { ok: false; reason: VisionFailure | 'not_job' }

export async function readJobScreenshots(images: readonly VisionImage[]): Promise<JobReadResult> {
  const result = await readImagesAsJson({
    system: JOB_SYSTEM,
    schema: JOB_SCHEMA,
    prompt: images.length > 1 ? 'Read the job shown across these screenshots.' : 'Read the job in this screenshot.',
    images,
    effort: 'low',
  })
  if (!result.ok) return result
  const data = result.data
  const reading: JobReading = {
    jobNumber: readJobNumber(data.job_number),
    date: readDateKey(data.date),
    start: readTime(data.start_time),
    end: readTime(data.end_time),
    passenger: readText(data.passenger, 80),
    pickup: readText(data.pickup, TRIP_PLACE_MAX),
    dropoff: readText(data.dropoff, TRIP_PLACE_MAX),
    requirements: readText(data.requirements, TEXT_MAX),
    charges: readCharges(data.charges),
    collect: typeof data.collect === 'boolean' ? data.collect : null,
    billing: readText(data.billing_method, 60),
    account: readText(data.account, 80),
    serviceType: readText(data.service_type, 80),
    vehicle: readText(data.vehicle, 30),
  }
  const found = reading.jobNumber || reading.charges.length > 0 || reading.date
  if (data.is_job !== true || !found) return { ok: false, reason: 'not_job' }
  return { ok: true, reading }
}

// ── Reporte de pago ───────────────────────────────────────────────────────────

export interface PayrollBlock {
  conf: string
  date: string | null
  time: string | null
  durationHours: number | null
  pickup: string | null
  dropoff: string | null
  lines: PaidLine[]
  /** "Trip Total" impreso en el reporte */
  printedTotal: number | null
  /** Las líneas suman el total impreso y el bloque se ve completo */
  consistent: boolean
  /** Se ve entero en la foto: nada cortado por el borde, tapado o ilegible */
  complete: boolean
}

/**
 * La foto se tomó con el marco de un trabajo (JobFrameCamera): se lee ese
 * trabajo y no los pedazos de los de arriba o abajo que se ven en el borde
 */
export const ONE_JOB_NOTE = 'This photo was taken around a single trip block of the report. Pieces of the trips above or below it may show cut off at the top or bottom edge: ignore those pieces, do not return them and do not count them in unread_blocks.'

const PAYROLL_SYSTEM = `You read photos or screenshots of a driver payroll report from a limousine dispatch system (for example "Detailed Driver Payroll Report", often printed on paper and photographed with a phone, several trips per sheet). A photo may be rotated, tilted, curved or taken at an angle: read it in the orientation that makes the text upright. The report has one block per trip, each with a "Conf#" number, PU Date and PU Time, Duration, Routing Information and the pay columns.

Return one entry per block whose Conf# number is visible:
- conf_number: the Conf# exactly as printed.
- pu_date: the PU Date as YYYY-MM-DD ("11/04/2026" is "2026-11-04"); pu_time: the PU Time in 24-hour HH:MM ("01:00 PM" is "13:00").
- duration_hours: the Duration as a number ("1.40h" is 1.4).
- pickup and dropoff: from Routing Information (PU: and DO:), as printed.
- lines: every pay line that has an amount, from Base Charges Pay, Other Charges Pay, Fixed Base Pay, Overtime Pay, Other Inc./Ded./Reimb./Grat. and Trip Gratuity Pay. label is the charge name without its percentage; a name can wrap across two printed lines and its amount can be printed next to either of them or between them ("Flat" above "Rate (30.000%) $52.80" is label "Flat Rate", percent 30, amount 52.8; "Fuel" above "Surcharge (50.000%)" with $5.70 beside them is label "Fuel Surcharge", percent 50, amount 5.7; "TMP Fuel" above "Surcharge (100.000%)" is "TMP Fuel Surcharge"). Some trips also have an "Extra Stops" line in Base Charges Pay (the extra stops of that trip): it is its own line ("Extra Stops (30.000%) $7.50" is label "Extra Stops", percent 30, amount 7.5), never part of the Flat Rate. percent is null when no percentage is printed. Deductions are negative. "Trip Total" and "Total From Reservation" are not lines.
- trip_total: the "Trip Total" amount of the block.
- complete: false if any part of the block is cut off by the edge of the photo, covered or unreadable; true otherwise.

Also return unread_blocks: how many trip blocks you can see whose Conf# number is cut off, covered or unreadable (they are not in trips).

Copy every number exactly as printed. Never compute, round or guess a value that is not printed; if an amount cannot be read, leave that line out and set complete to false. Ignore summary totals that do not belong to a single Conf# block.`

const PAYROLL_SCHEMA = {
  type: 'object',
  properties: {
    is_payroll: { type: 'boolean' },
    trips: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          conf_number: { type: 'string' },
          pu_date: nullable('string'),
          pu_time: nullable('string'),
          duration_hours: nullable('number'),
          pickup: nullable('string'),
          dropoff: nullable('string'),
          lines: {
            type: 'array',
            items: {
              type: 'object',
              properties: { label: { type: 'string' }, percent: nullable('number'), amount: { type: 'number' } },
              required: ['label', 'percent', 'amount'],
              additionalProperties: false,
            },
          },
          trip_total: nullable('number'),
          complete: { type: 'boolean' },
        },
        required: ['conf_number', 'pu_date', 'pu_time', 'duration_hours', 'pickup', 'dropoff', 'lines', 'trip_total', 'complete'],
        additionalProperties: false,
      },
    },
    unread_blocks: { type: 'integer' },
  },
  required: ['is_payroll', 'trips', 'unread_blocks'],
  additionalProperties: false,
}

function readPaidLines(value: unknown): PaidLine[] {
  if (!Array.isArray(value)) return []
  const lines: PaidLine[] = []
  for (const raw of value.slice(0, FARE_LIMITS.lines)) {
    const item = raw as Record<string, unknown> | null
    const label = readText(item?.label, FARE_LIMITS.label)
    const amount = readNumber(item?.amount, -FARE_LIMITS.amount, FARE_LIMITS.amount)
    if (!label || amount === null) continue
    const percent = readNumber(item?.percent, 0, 100)
    lines.push({ label, percent: percent === null ? null : Math.round(percent * 1000) / 1000, amount: round2(amount) })
  }
  return lines
}

function readBlock(raw: unknown): PayrollBlock | null {
  const item = raw as Record<string, unknown> | null
  const conf = readJobNumber(item?.conf_number)
  if (!conf) return null
  const lines = readPaidLines(item?.lines)
  const printed = readNumber(item?.trip_total, -FARE_LIMITS.amount, FARE_LIMITS.amount)
  const printedTotal = printed === null ? null : round2(printed)
  const complete = item?.complete === true
  const consistent = complete && lines.length > 0 && printedTotal !== null && Math.abs(sumAmounts(lines) - printedTotal) < 0.005
  return {
    conf,
    date: readDateKey(item?.pu_date),
    time: readTime(item?.pu_time),
    durationHours: readNumber(item?.duration_hours, 0, 24),
    pickup: readText(item?.pickup, TRIP_PLACE_MAX),
    dropoff: readText(item?.dropoff, TRIP_PLACE_MAX),
    lines,
    printedTotal,
    consistent,
    complete,
  }
}

/** El mismo viaje en dos fotos: se queda el que cuadra o el más completo */
function better(a: PayrollBlock, b: PayrollBlock): PayrollBlock {
  if (a.consistent !== b.consistent) return a.consistent ? a : b
  return b.lines.length > a.lines.length ? b : a
}

export type PayrollReadResult =
  | { ok: true; blocks: PayrollBlock[]; /** Viajes que se ven pero sin su Conf# legible */ unread: number }
  | { ok: false; reason: VisionFailure | 'not_payroll' }
  /** Una foto de un trabajo trae varios enteros: hay que tomar una por trabajo */
  | { ok: false; reason: 'many_jobs'; count: number }

/**
 * `oneJob`: la foto salió del marco de un trabajo. Se queda solo el trabajo que
 * se ve entero; si se ven enteros varios, no se lee (podrían mezclarse).
 */
export async function readPayrollReport(images: readonly VisionImage[], options: { oneJob?: boolean } = {}): Promise<PayrollReadResult> {
  const prompt = options.oneJob
    ? `Read the trip block in this photo of the payroll report. ${ONE_JOB_NOTE}`
    : images.length > 1 ? 'Read every trip block in these pages of the payroll report.' : 'Read every trip block in this payroll report.'
  const result = await readImagesAsJson({ system: PAYROLL_SYSTEM, schema: PAYROLL_SCHEMA, prompt, images, effort: 'medium' })
  if (!result.ok) return result
  const trips = Array.isArray(result.data.trips) ? result.data.trips : []
  const byConf = new Map<string, PayrollBlock>()
  for (const raw of trips.slice(0, FARE_LIMITS.payrollItems)) {
    const block = readBlock(raw)
    if (!block) continue
    const seen = byConf.get(block.conf)
    byConf.set(block.conf, seen ? better(seen, block) : block)
  }
  if (result.data.is_payroll !== true || byConf.size === 0) return { ok: false, reason: 'not_payroll' }
  const unread = Math.round(readNumber(result.data.unread_blocks, 0, FARE_LIMITS.payrollItems) ?? 0)
  const blocks = [...byConf.values()]
  if (options.oneJob) {
    const whole = blocks.filter(block => block.complete)
    if (whole.length > 1) return { ok: false, reason: 'many_jobs', count: whole.length }
    if (whole.length === 1) return { ok: true, blocks: whole, unread: 0 }
  }
  return { ok: true, blocks, unread }
}
