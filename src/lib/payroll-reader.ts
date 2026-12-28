// Lee con IA una hoja del reporte de pago de la compañía: los viajes con todo
// su detalle, la tabla resumen de la semana o la última hoja con el total.
// Cada hoja se lee dos veces por separado y se comparan las lecturas; si algo no
// coincide o no suma, se lee una tercera: de aquí puede salir un reclamo. Solo
// servidor.

import { nullable, readDateKey, readImagesAsJson, readNumber, readText, readTime, type VisionFailure, type VisionImage } from './ai-vision'
import { round2 } from './job-pay'
import { crossCheckSheets, needsThirdRead, settleDoubts } from './payroll-audit'
import { ONE_JOB_NOTE } from './fare-reader'
import { LINE_SECTIONS, parseReportTrip, REPORT_LIMITS, type ReportSheet, type ReportTrip } from './payroll-report'

const SYSTEM = `You read one photo of one sheet of a chauffeur/limousine driver payroll report (often printed on paper and photographed with a phone). The photo may be rotated, tilted, curved or taken at an angle: read it in the orientation that makes the text upright.

A sheet is one of these:
- "detail": a "Detailed Driver Payroll Report". One block per trip with Conf#, PU Date, PU Time, Type, Duration, Status, Vehicle Type, Routing Information and the pay columns (Base Charges Pay, Other Charges Pay, Trip Gratuity Pay, Fixed Base Pay, Overtime Pay, Other Inc./Ded./Reimb./Grat.) and a "Trip Total". It can end with a summary box.
- "table": a "Driver Payroll Report" with one row per trip and columns such as PU Date, Conf #, Base From Res, Other From Res, Grat From Res, Extra Grat, Driver Gratuity, Hourly, OT, Fixed Amt, Other, Deduct, Total, followed by a totals row and "Total Net Pay".
- "totals": a last page with only totals ("Total Payroll", "Total Trips") and no trips.
- "other": anything else.

Return:
- sheet: the kind of sheet.
- trips: one entry per trip block or table row whose Conf# number is visible:
  - conf_number: exactly as printed.
  - pu_date: YYYY-MM-DD ("11/04/2026" is "2026-11-04"); pu_time: 24-hour HH:MM ("01:00 PM" is "13:00"), null if not printed.
  - duration_hours: the Duration as a number ("1.40h" is 1.4). It is not the hours paid.
  - vehicle: the Vehicle Type as printed.
  - pickup and dropoff: from Routing Information (PU: and DO:), as printed.
  - lines: every pay amount of the trip that is not zero.
    - section: "base" for Base Charges Pay (Flat Rate, Hourly Rate, Extra Stops) or Base From Res; "charges" for Other Charges Pay (Tolls, Parking, Fuel Surcharge, TMP Fuel Surcharge) or Other From Res; "trip_gratuity" for Trip Gratuity Pay (Std Grat, Coach and Van Gratuity) or Grat From Res; "fixed_base" for Fixed Base Pay or the Hourly column; "overtime" for Overtime Pay or OT; "other" for Other Inc./Ded./Reimb./Grat. or the columns Extra Grat, Driver Gratuity, Fixed Amt, Other and Deduct.
    - label: the charge name without its percentage. A name can wrap across two printed lines, with its amount printed beside either of them or between them ("Flat" above "Rate (70.000%) $73.50" is label "Flat Rate", percent 70, amount 73.5; "TMP Fuel" above "Surcharge (100.000%)" is "TMP Fuel Surcharge"). Some trips also have an "Extra Stops" line (the extra stops of that trip), usually under the Flat Rate: it is its own line ("Extra Stops (70.000%) $17.50" is label "Extra Stops", percent 70, amount 17.5), never part of the Flat Rate. For Fixed Base Pay the label is "Fixed Base Pay". In a table the label is the column name.
    - percent: null when no percentage is printed.
    - hours and rate: only when printed as hours at a rate ("12.00h @ $30.00" is hours 12, rate 30); otherwise null.
    - amount: the printed amount; deductions are negative.
  - trip_total: the "Trip Total" of the block or the Total of the row.
  - complete: false if any part of the block or row is cut off by the edge of the photo, covered or unreadable; true otherwise.
- unread_blocks: how many trips you can see whose Conf# number is cut off, covered or unreadable (they are not in trips).
- period_start and period_end: the pay week or pay period printed on the sheet, as YYYY-MM-DD ("Monday, October 5, 2026 - Sunday, October 11, 2026"), null if not printed.
- total_amount: the grand total printed on the sheet that covers the whole report or week ("Total Net Pay", "Total Payroll", or the Total of the summary box); null if not printed. total_trips: the number of trips printed next to it; null if not printed.

"Trip Total" and "Total From Reservation" are never lines. Copy every number exactly as printed. Never compute, round or guess a value that is not printed; if an amount cannot be read, leave that line out and set complete to false.`

const SCHEMA = {
  type: 'object',
  properties: {
    sheet: { type: 'string', enum: ['detail', 'table', 'totals', 'other'] },
    trips: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          conf_number: { type: 'string' },
          pu_date: nullable('string'),
          pu_time: nullable('string'),
          duration_hours: nullable('number'),
          vehicle: nullable('string'),
          pickup: nullable('string'),
          dropoff: nullable('string'),
          lines: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                section: { type: 'string', enum: LINE_SECTIONS },
                label: { type: 'string' },
                percent: nullable('number'),
                hours: nullable('number'),
                rate: nullable('number'),
                amount: { type: 'number' },
              },
              required: ['section', 'label', 'percent', 'hours', 'rate', 'amount'],
              additionalProperties: false,
            },
          },
          trip_total: nullable('number'),
          complete: { type: 'boolean' },
        },
        required: ['conf_number', 'pu_date', 'pu_time', 'duration_hours', 'vehicle', 'pickup', 'dropoff', 'lines', 'trip_total', 'complete'],
        additionalProperties: false,
      },
    },
    unread_blocks: { type: 'integer' },
    period_start: nullable('string'),
    period_end: nullable('string'),
    total_amount: nullable('number'),
    total_trips: nullable('integer'),
  },
  required: ['sheet', 'trips', 'unread_blocks', 'period_start', 'period_end', 'total_amount', 'total_trips'],
  additionalProperties: false,
}

function readTrip(raw: unknown, summary: boolean): ReportTrip | null {
  const item = raw as Record<string, unknown> | null
  const lines = Array.isArray(item?.lines) ? item.lines.slice(0, REPORT_LIMITS.lines) : []
  const parsed = parseReportTrip({
    conf: item?.conf_number,
    date: readDateKey(item?.pu_date),
    time: readTime(item?.pu_time),
    durationHours: item?.duration_hours,
    vehicle: readText(item?.vehicle, 30),
    pickup: readText(item?.pickup, REPORT_LIMITS.text),
    dropoff: readText(item?.dropoff, REPORT_LIMITS.text),
    lines: lines.map(line => {
      const row = line as Record<string, unknown> | null
      return { ...row, section: typeof row?.section === 'string' ? row.section.toLowerCase() : null }
    }),
    printedTotal: item?.trip_total,
    complete: item?.complete,
    summary,
  })
  return parsed.ok ? parsed.value : null
}

export type SheetReadResult =
  | { ok: true; sheet: ReportSheet }
  | { ok: false; reason: VisionFailure | 'not_payroll' }
  /** Una foto de un trabajo trae varios enteros: hay que tomar una por trabajo */
  | { ok: false; reason: 'many_jobs'; count: number }

const PROMPTS = [
  'Read this sheet of the payroll report.',
  'Read this sheet of the payroll report. Start with the last trip on the sheet and work up to the first one, and look at every digit of each number, hour and amount again before you write it.',
] as const

const THIRD_PROMPT = 'Read this sheet of the payroll report. Two earlier readings did not agree or their lines did not add up to the Trip Total. For each trip, go through every pay column in turn (Base Charges Pay, Other Charges Pay, Trip Gratuity Pay, Fixed Base Pay, Overtime Pay, Other Inc./Ded./Reimb./Grat.) and write down every printed amount, also the small ones beside a wrapped label.'

/** Si una lectura se atrasa, se responde con lo que haya antes de que venza la función (60 s) */
const READ_DEADLINE_MS = 52_000
/** Con menos tiempo que este no se empieza la tercera lectura */
const MIN_READ_MS = 15_000

/**
 * Lee la hoja dos veces a la vez y, si queda alguna duda, una tercera. Con una
 * sola lectura buena sigue, pero queda dicho (`readTwice`). `oneJob`: la foto
 * salió del marco de un trabajo (se queda solo el que se ve entero).
 */
export async function readPayrollSheet(image: VisionImage, options: { oneJob?: boolean } = {}): Promise<SheetReadResult> {
  const startedAt = Date.now()
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<SheetReadResult>(resolve => {
    timer = setTimeout(() => resolve({ ok: false, reason: 'unavailable' }), READ_DEADLINE_MS)
  })
  const note = options.oneJob ? ` ${ONE_JOB_NOTE}` : ''
  const read = (prompt: string) => Promise.race([readOnce(image, prompt + note), late])
  const done = (result: SheetReadResult) => (options.oneJob ? oneJobOnly(result) : result)
  try {
    const [first, second] = await Promise.all(PROMPTS.map(read))
    if (!first.ok || !second.ok) return done(second.ok ? second : first)
    const sheet = crossCheckSheets(first.sheet, second.sheet)
    if (!needsThirdRead(sheet) || READ_DEADLINE_MS - (Date.now() - startedAt) < MIN_READ_MS) return done({ ok: true, sheet })
    const third = await read(THIRD_PROMPT)
    return done({ ok: true, sheet: third.ok ? settleDoubts(sheet, [first.sheet, second.sheet], third.sheet) : sheet })
  } finally {
    clearTimeout(timer)
  }
}

/**
 * La foto de un trabajo: se queda el trabajo que se ve entero (sin los pedazos
 * de los vecinos). Si se ven enteros varios no se usa: podrían mezclarse. Las
 * filas de una tabla resumen no cambian.
 */
function oneJobOnly(result: SheetReadResult): SheetReadResult {
  if (!result.ok) return result
  const blocks = result.sheet.trips.filter(trip => !trip.summary)
  if (blocks.length === 0) return result
  const whole = blocks.filter(trip => trip.complete)
  if (whole.length > 1) return { ok: false, reason: 'many_jobs', count: whole.length }
  if (whole.length === 1) return { ok: true, sheet: { ...result.sheet, trips: whole, unread: 0 } }
  return result
}

async function readOnce(image: VisionImage, prompt: string): Promise<SheetReadResult> {
  const result = await readImagesAsJson({ system: SYSTEM, schema: SCHEMA, prompt, images: [image], effort: 'medium' })
  if (!result.ok) return result
  const { data } = result
  const kind = typeof data.sheet === 'string' ? data.sheet.toLowerCase() : 'other'
  const trips = (Array.isArray(data.trips) ? data.trips : [])
    .slice(0, REPORT_LIMITS.trips)
    .map(raw => readTrip(raw, kind === 'table'))
    .filter((trip): trip is ReportTrip => trip !== null)
  const start = readDateKey(data.period_start)
  const end = readDateKey(data.period_end)
  const total = readNumber(data.total_amount, 0, 1_000_000)
  if (kind === 'other' || (trips.length === 0 && total === null)) return { ok: false, reason: 'not_payroll' }
  return {
    ok: true,
    sheet: {
      trips,
      unread: Math.round(readNumber(data.unread_blocks, 0, REPORT_LIMITS.trips) ?? 0),
      period: start && end && start <= end ? { start, end } : null,
      total: total === null ? null : round2(total),
      totalTrips: readNumber(data.total_trips, 0, 10_000),
    },
  }
}
