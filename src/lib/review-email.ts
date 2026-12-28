// El correo que pide a la compañía revisar un pago. Va en inglés, que es como
// trabaja su oficina: un mensaje cordial (que se puede modificar), qué está mal,
// lo pagado frente a lo que debe ser, todos los datos del trabajo, las capturas
// del GPS y la foto de la hoja del reporte. Sin Prisma.

import { attachment, emailDocument, htmlLines, INK, LINE, mapsUrl, MUTED, SOFT, type EmailAttachment, type EmailPhoto } from './email-html'
import { formatDecimalHours, formatHM, formatMiles, formatTripMinutes } from './display'
import { paidByPart, round2, SAME_MONEY, sumParts, type PaidPart, type PayPart } from './job-pay'
import type { FaultKind, FaultValue, PayFault } from './pay-faults'
import { vehicleLabel } from './payment-jobs'
import { HOLIDAY_STRIPE, holidayIcon, type Holiday } from './holiday'
import { escapeHtml, formatTime12, money } from './report-format'
import { greetingName, RECIPIENT_PHOTO_SHOWN, splitGreeting } from './recipient-photo'
import type { ReportIdentity } from './report-identity'
import type { ReviewTexts } from './reviewed-pay'
import { stopPlaces, type RouteStop } from './route-stops'

/** Una hoja del reporte: si trae varios de los trabajos, se adjunta una sola vez */
export interface SheetPhotoData extends EmailPhoto {
  hash: string
}

export interface ReviewEmailJob {
  id: string
  /** YYYY-MM-DD */
  date: string
  startTime: Date
  endTime: Date | null
  jobNumber: string | null
  vehicle: string | null
  serviceType: string | null
  seconds: number | null
  breakSeconds: number
  period: { start: string; end: string }
  trip: { from: string | null; to: string | null; miles: number | null; minutes: number | null; roundTrip: boolean; stops?: RouteStop[] } | null
  /** Capturas del GPS */
  gps: EmailPhoto[]
  sheets: SheetPhotoData[]
  /** Lo que pagaron, por partes */
  parts: PaidPart[]
  /** Lo que se pide corregir */
  faults: PayFault[]
  /** Otras fallas que no se piden (p. ej. la app no está segura) */
  notAsked: FaultKind[]
  /** false: no se ha cotejado con el reporte; no se sabe lo que pagaron y no va la cuenta */
  reviewed: boolean
}

export interface ReviewSender extends ReportIdentity {
  email: string
}

interface ReviewEmailInput {
  jobs: readonly ReviewEmailJob[]
  company: { name: string; color: string }
  sender: ReviewSender
  /** Número de este pedido de revisión */
  ticket: number
  /** El asunto, el mensaje y la despedida, ya en inglés */
  texts: ReviewTexts
  /** En diciembre lleva unos detalles navideños */
  holiday: Holiday | null
  /** La foto de quien recibe el correo, junto al saludo (opcional) */
  recipientPhoto?: EmailPhoto | null
  /** De dónde sale cada imagen: en el correo va adjunta (cid) y en la vista previa, de la app */
  imageSrc?: (kind: PhotoKind, photo: EmailPhoto) => string
}

type PhotoKind = 'sheet' | 'gps' | 'recipient'

// ── Fechas y textos en inglés ─────────────────────────────────────────────────

const utcDate = (key: string) => new Date(`${key}T00:00:00Z`)
const longFormat = new Intl.DateTimeFormat('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
const shortFormat = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })

/** "Saturday, October 24, 2026" */
const longDate = (key: string) => longFormat.format(utcDate(key))
/** "Oct 24, 2026" */
const shortDate = (key: string) => shortFormat.format(utcDate(key))
/** "5.43 h (5h 26m)": la oficina paga en decimal, y así nadie lee 5.43 como 5:43 */
const hours = formatDecimalHours
/** "5" o "4.5" */
const plain = (value: number) => String(round2(value))
const list = (items: readonly string[]) => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`)

const SERVICES: Record<string, string> = { hourly: 'Hourly', 'point-to-point': 'Point to Point' }

const vehicleName = (job: ReviewEmailJob) => vehicleLabel(job.vehicle)

/** Qué está mal, en una frase que se entiende sin ver la tabla */
function faultSentence(job: ReviewEmailJob, fault: PayFault): { title: string; text: string } {
  const { kind, paidValue, dueValue } = fault
  const paid = paidValue.amount ?? 0
  const due = dueValue.amount ?? 0
  switch (kind) {
    case 'rate':
      return { title: 'Hourly rate', text: `this job was paid at ${money(paidValue.rate ?? 0)} per hour. The agreed rate is ${money(dueValue.rate ?? 0)} per hour.` }
    case 'minimum':
      return { title: 'Minimum hours', text: `${hours(paidValue.hours ?? 0)} were paid. The agreed minimum is ${plain(dueValue.hours ?? 0)} hours per job.` }
    case 'gratuity': {
      const vehicle = vehicleName(job)
      return { title: 'Gratuity', text: `${paid > 0 ? `${money(paid)} was paid` : 'it was not paid'}. The agreed gratuity${vehicle ? ` for a ${vehicle}` : ''} is ${money(due)}.` }
    }
    case 'drive':
      return { title: 'Drive time', text: `${paid > 0 ? `${money(paid)} was paid` : 'it was not paid'}. This job had ${hours(dueValue.hours ?? 0)} of drive time, which is ${money(due)} at ${money(dueValue.rate ?? 0)} per hour.` }
    case 'hours':
      return { title: 'Hours worked', text: `${hours(paidValue.hours ?? 0)} were paid. My record shows ${hours(dueValue.hours ?? 0, dueValue.seconds ?? undefined)} worked.` }
    case 'other': {
      const said = (fault.detail ?? fault.name).trim()
      const detail = /[.!?]$/.test(said) ? said : `${said}.`
      return { title: 'Issue', text: due > 0 ? `${detail} The amount missing is ${money(due)}.` : detail }
    }
  }
}

// ── La cuenta: lo pagado y lo que debe ser ────────────────────────────────────

const PART_NAMES: Record<PayPart, string> = { hours: 'Fixed Base Pay', overtime: 'Overtime Pay', drive: 'Drive Time', gratuity: 'Gratuity', other: 'Other' }
const PART_ORDER: readonly PayPart[] = ['hours', 'overtime', 'drive', 'gratuity', 'other']
/** En qué parte del pago está cada falla */
const FAULT_PART: Record<FaultKind, PayPart> = { rate: 'hours', minimum: 'hours', hours: 'hours', gratuity: 'gratuity', drive: 'drive', other: 'other' }

interface ReviewRow {
  name: string
  paid: { amount: number; detail: string | null }
  /** null: no se pide corregir, pero tampoco se da por bueno */
  due: { amount: number; detail: string | null } | null
  wrong: boolean
}

const detailOf = ({ hours: count, rate }: Pick<FaultValue, 'hours' | 'rate'>) => (count === null ? null : rate === null ? hours(count) : `${hours(count)} × ${money(rate)}`)

/** Horas y tarifa corregidas, si de verdad dan ese monto */
function dueDetail(paid: Pick<FaultValue, 'hours' | 'rate'>, faults: readonly PayFault[], amount: number): string | null {
  const count = faults.reduce<number | null>((most, { dueValue }) => (dueValue.hours === null ? most : Math.max(most ?? 0, dueValue.hours)), null) ?? paid.hours
  const rate = faults.find(fault => fault.dueValue.rate !== null)?.dueValue.rate ?? paid.rate
  return count !== null && rate !== null && Math.abs(round2(count * rate) - amount) < SAME_MONEY ? detailOf({ hours: count, rate }) : null
}

export function reviewRows({ parts, faults, notAsked }: Pick<ReviewEmailJob, 'parts' | 'faults' | 'notAsked'>): ReviewRow[] {
  const paid = paidByPart(parts)
  return PART_ORDER.flatMap((part): ReviewRow[] => {
    const value = paid[part]
    // Lo escrito a mano sin monto no cambia la cuenta: va solo en lo que hay que corregir
    const asked = faults.filter(fault => FAULT_PART[fault.kind] === part && (fault.kind !== 'other' || fault.missing > 0))
    if (!value && asked.length === 0) return []
    const amount = value?.amount ?? 0
    const base = { hours: value?.hours ?? null, rate: value?.rate ?? null }
    const row = { name: PART_NAMES[part], paid: { amount, detail: value ? detailOf(base) : 'Not paid' } }
    if (asked.length > 0) {
      const due = round2(amount + asked.reduce((sum, fault) => sum + fault.missing, 0))
      return [{ ...row, due: { amount: due, detail: dueDetail(base, asked, due) }, wrong: true }]
    }
    return [{ ...row, due: notAsked.some(kind => FAULT_PART[kind] === part) ? null : row.paid, wrong: false }]
  })
}

export const reviewMissing = (jobs: readonly Pick<ReviewEmailJob, 'faults'>[]): number =>
  round2(jobs.flatMap(job => job.faults).reduce((sum, fault) => sum + fault.missing, 0))

// ── Los datos del trabajo ─────────────────────────────────────────────────────

const heading = (job: ReviewEmailJob) => (job.jobNumber ? `Job #${job.jobNumber}` : `Job of ${shortDate(job.date)}`)

/** Las paradas extra (ST) y esperas (WT) de la hoja del viaje, como las dice la compañía */
function stopRows(stops: readonly RouteStop[]): [string, string][] {
  const places = stops.filter(stop => stop.kind === 'stop').length
  let n = 0
  return stops.map((stop): [string, string] => {
    if (stop.kind === 'wait') return ['Wait', stop.place]
    n += 1
    return [places === 1 ? 'Extra stop' : `Stop ${n}`, stop.place]
  })
}

function jobRows(job: ReviewEmailJob): [string, string][] {
  const { trip } = job
  const time = `${formatTime12(job.startTime)}${job.endTime ? ` – ${formatTime12(job.endTime)}` : ''}`
  const rows: ([string, string | null])[] = [
    ['Job / Conf #', job.jobNumber],
    ['Date', longDate(job.date)],
    ['Time worked', `${time}${job.seconds ? ` (${formatHM(job.seconds)})` : ''}`],
    ['Unpaid break', job.breakSeconds > 0 ? `${Math.round(job.breakSeconds / 60)} min, already deducted` : null],
    ['Vehicle', vehicleName(job)],
    ['Service', job.serviceType ? SERVICES[job.serviceType] ?? job.serviceType : null],
    ['Pay period', `${shortDate(job.period.start)} – ${shortDate(job.period.end)}`],
    ['Pickup', trip?.from ?? null],
    ...stopRows(trip?.stops ?? []),
    ['Drop-off', trip?.to ? `${trip.to}${trip.roundTrip ? ' (round trip)' : ''}` : null],
    ['Route', trip ? [trip.miles === null ? null : formatMiles(trip.miles), trip.minutes === null ? null : formatTripMinutes(trip.minutes)].filter(Boolean).join(' · ') : null],
  ]
  return rows.filter((row): row is [string, string] => Boolean(row[1]))
}

/** "job-123456" o "job-2026-11-29" para los nombres de los adjuntos */
function fileStem(job: ReviewEmailJob): string {
  const safe = (job.jobNumber ?? '').replaceAll(/[^A-Za-z0-9-]+/g, '').slice(0, 30)
  return `job-${safe || job.date}`
}

/** Cada hoja una sola vez, con los trabajos que trae */
export function uniqueSheets(jobs: readonly ReviewEmailJob[]): { photo: SheetPhotoData; jobs: ReviewEmailJob[] }[] {
  const sheets = new Map<string, { photo: SheetPhotoData; jobs: ReviewEmailJob[] }>()
  for (const job of jobs) {
    for (const photo of job.sheets) {
      const seen = sheets.get(photo.hash)
      if (seen) seen.jobs.push(job)
      else sheets.set(photo.hash, { photo, jobs: [job] })
    }
  }
  return [...sheets.values()]
}

/** Bytes de todas las imágenes adjuntas */
export function reviewBytes(jobs: readonly ReviewEmailJob[]): number {
  const photos: EmailPhoto[] = [...uniqueSheets(jobs).map(sheet => sheet.photo), ...jobs.flatMap(job => job.gps)]
  return photos.reduce((sum, photo) => sum + photo.data.length, 0)
}

// ── Lo que se puede modificar ─────────────────────────────────────────────────

const HOLIDAY_WISHES: Record<Holiday, string> = {
  christmas: 'I wish you and your family a Merry Christmas and a Happy New Year!',
  newYear: 'I wish you and your family a happy and healthy New Year!',
}

/** El asunto, el mensaje y la despedida que propone la app */
export function reviewTexts({ jobs, sender, ticket, holiday, followUp }: Pick<ReviewEmailInput, 'jobs' | 'sender' | 'ticket' | 'holiday'> & { followUp: boolean }): ReviewTexts {
  const single = jobs.length === 1
  const [first] = jobs
  const last = jobs[jobs.length - 1]
  const missing = reviewMissing(jobs)
  const paid = round2(jobs.reduce((sum, job) => sum + sumParts(job.parts), 0))
  const when = first.date === last.date ? shortDate(first.date) : `${shortDate(first.date)} – ${shortDate(last.date)}`
  const which = single ? heading(first) : `the ${jobs.length} jobs below`
  const reason = followUp
    ? `I am following up on Ticket #${ticket}, about the pay for ${which}.`
    : `While going over my payroll report, I noticed a difference in the pay for ${which}.`
  const sheets = uniqueSheets(jobs).length
  const gps = jobs.reduce((sum, job) => sum + job.gps.length, 0)
  const photos = [
    ...(sheets > 0 ? [`the photo${sheets > 1 ? 's' : ''} of the payroll report`] : []),
    ...(gps > 0 ? [`the GPS screenshot${gps > 1 ? 's' : ''} of the trip${single ? '' : 's'}`] : []),
  ]
  return {
    subject: ['Pay review request', `Ticket #${ticket}`, single ? heading(first) : `${jobs.length} jobs`, ...(single && !first.jobNumber ? [] : [when]), sender.label].join(' · '),
    opening: [
      'Hello,',
      'I hope you are doing well, and thank you for all the work you do with payroll.',
      missing > 0 && jobs.every(job => job.reviewed)
        ? `${reason} The report shows ${money(paid)} and it should be ${money(round2(paid + missing))}, so ${money(missing)} is missing. Could you please help me by reviewing it?`
        : `${reason}${missing > 0 ? ` I believe ${money(missing)} is missing.` : ''} Could you please help me by reviewing it?`,
      `To make it easier to check, all the details are below${photos.length > 0 ? `, along with ${list(photos)}` : ''}.`,
    ].join('\n\n'),
    closing: [
      'Thank you very much for your time and for helping me resolve this. I really appreciate it.',
      'If you need anything else from me, just reply to this email and I will be glad to help.',
      ...(holiday ? [HOLIDAY_WISHES[holiday]] : []),
      'Kind regards,',
    ].join('\n\n'),
  }
}

// ── El correo ─────────────────────────────────────────────────────────────────

const cidOf = (kind: PhotoKind, photo: EmailPhoto) => `${kind}-${photo.id}@meditron`

/**
 * El mensaje de entrada. Con la foto de quien lo recibe, el saludo ("Hello,
 * Jason,") va a su lado, en una tabla (así se alinea también en Outlook). La
 * foto ya viene recortada en círculo, con lo de afuera transparente: se ve
 * redonda también donde no se redondean las imágenes (Outlook en Windows).
 */
function openingHtml(opening: string, photoSrc: string | null): string {
  if (!photoSrc) return `<tr><td style="padding:16px 16px 0;font-size:14px;line-height:1.6;">${htmlLines(opening)}</td></tr>`
  const { greeting, rest } = splitGreeting(opening)
  const below = greeting === null ? opening : rest
  const size = RECIPIENT_PHOTO_SHOWN
  const photo = `<img src="${escapeHtml(photoSrc)}" alt="${escapeHtml(greetingName(opening) ?? 'Photo')}" width="${size}" height="${size}" style="display:block;width:${size}px;height:${size}px;border:0;border-radius:50%;outline:none;text-decoration:none;">`
  return `<tr><td style="padding:18px 16px 0;font-size:14px;line-height:1.6;">
    <table role="presentation" cellspacing="0" cellpadding="0" border="0" style="border-collapse:collapse;"><tr>
      <td width="${size}" style="width:${size}px;vertical-align:middle;">${photo}</td>
      ${greeting === null ? '' : `<td width="14" style="width:14px;font-size:0;line-height:0;">&nbsp;</td>
      <td style="vertical-align:middle;font-size:17px;font-weight:600;line-height:1.4;">${htmlLines(greeting)}</td>`}
    </tr></table>
    ${below ? `<div style="margin-top:14px;">${htmlLines(below)}</div>` : ''}
  </td></tr>`
}

/** Cuerpo (HTML y texto) y adjuntos */
export function buildReviewEmail({ jobs, company, sender, ticket, holiday, recipientPhoto = null, texts: { subject, opening, closing }, imageSrc = (kind, photo) => `cid:${cidOf(kind, photo)}` }: ReviewEmailInput) {
  const missing = reviewMissing(jobs)
  const sheets = uniqueSheets(jobs)
  const files: EmailAttachment[] = [
    ...sheets.map(({ photo, jobs: [owner] }, i) => attachment(photo, `${fileStem(owner)}-payroll-report${sheets.length > 1 ? `-${i + 1}` : ''}`, cidOf('sheet', photo))),
    ...jobs.flatMap(job => job.gps.map((photo, i) => attachment(photo, `${fileStem(job)}-gps-${i + 1}`, cidOf('gps', photo)))),
  ]
  // La foto de quien lo recibe va dentro del correo, no entre los archivos que se mandan
  const attachments: EmailAttachment[] = recipientPhoto ? [...files, attachment(recipientPhoto, 'recipient-photo', cidOf('recipient', recipientPhoto))] : files

  // ── HTML ──
  const label = (text: string) => `<div style="font-size:12px;text-transform:uppercase;letter-spacing:.05em;color:${MUTED};margin:18px 0 6px;">${escapeHtml(text)}</div>`
  // La cuenta de debajo del monto se parte antes del «×» (nunca en medio de las horas o del precio): así el correo cabe en un teléfono de 360
  const detail = (text: string) => text.split(' × ').map((part, i) => `<span style="white-space:nowrap;">${i > 0 ? '× ' : ''}${escapeHtml(part)}</span>`).join(' ')
  const cell = (value: ReviewRow['due'], style: string) => `<td style="padding:9px 8px;border-bottom:1px solid ${LINE};text-align:right;vertical-align:top;font-size:14px;${style}">${value === null ? '—' : `${escapeHtml(money(value.amount))}${value.detail ? `<div style="font-size:12px;font-weight:400;color:${MUTED};">${detail(value.detail)}</div>` : ''}`}</td>`
  const head = (text: string, align: string) => `<th align="${align}" style="padding:8px;border-bottom:1px solid ${LINE};font-size:12px;font-weight:600;color:${MUTED};text-align:${align};">${text}</th>`
  const total = (name: string, left: string, right: string, style: string) =>
    `<tr style="${style}"><td style="padding:10px 8px;font-size:14px;font-weight:700;">${name}</td><td style="padding:10px 8px;font-size:14px;font-weight:700;text-align:right;">${left}</td><td style="padding:10px 8px;font-size:14px;font-weight:700;text-align:right;">${right}</td></tr>`

  const payTable = (job: ReviewEmailJob) => {
    const own = sumParts(job.parts)
    const short = reviewMissing([job])
    return `<table width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;border:1px solid ${LINE};">
      <tr style="background:${SOFT};">${head('Pay', 'left')}${head('Paid', 'right')}${head('Correct pay', 'right')}</tr>
      ${reviewRows(job).map(row => `<tr${row.wrong ? ' style="background:#fdf3e1;"' : ''}><td style="padding:9px 8px;border-bottom:1px solid ${LINE};font-size:14px;vertical-align:top;${row.wrong ? 'font-weight:700;' : ''}">${escapeHtml(row.name)}</td>${cell(row.paid, '')}${cell(row.due, row.wrong ? 'font-weight:700;' : '')}</tr>`).join('')}
      ${total('Trip Total', money(own), money(round2(own + short)), '')}
      ${short > 0 ? total('Amount missing', '', money(short), `background:${INK};color:#ffffff;`) : ''}
    </table>`
  }

  const routeLink = ({ trip }: ReviewEmailJob) => (trip?.from && trip.to
    ? `<div style="margin-top:8px;"><a href="${escapeHtml(mapsUrl(trip.from, trip.to, trip.roundTrip, stopPlaces(trip.stops ?? [])))}" style="color:${INK};font-size:13px;font-weight:600;">View route on Google Maps</a></div>`
    : '')

  // Una sola se ve grande, para leer las millas y el tiempo; varias van de a dos
  const gpsWidth = (job: ReviewEmailJob) => (job.gps.length === 1 ? 320 : 240)

  const jobHtml = (job: ReviewEmailJob) => `<tr><td style="padding:18px 16px 0;">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border:1px solid ${LINE};border-radius:12px;"><tr><td style="padding:14px;">
      <div style="font-size:19px;font-weight:700;">${escapeHtml(heading(job))}</div>
      <div style="font-size:13px;color:${MUTED};margin-top:2px;">${escapeHtml(longDate(job.date))}</div>
      ${label('What needs to be corrected')}
      ${job.faults.map(fault => faultSentence(job, fault)).map(({ title, text }) => `<div style="font-size:14px;line-height:1.55;margin-bottom:6px;"><b>${escapeHtml(title)}:</b> ${escapeHtml(text)}</div>`).join('')}
      ${job.reviewed ? `<div style="height:8px;"></div>${payTable(job)}` : ''}
      ${label('Job details')}
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;">${jobRows(job).map(([name, value]) =>
        `<tr><td style="padding:6px 0;border-bottom:1px solid ${LINE};color:${MUTED};font-size:13px;width:34%;vertical-align:top;">${escapeHtml(name)}</td><td style="padding:6px 0;border-bottom:1px solid ${LINE};font-size:14px;font-weight:600;vertical-align:top;">${escapeHtml(value)}</td></tr>`).join('')}</table>
      ${routeLink(job)}
      ${job.gps.length > 0 ? `${label(job.gps.length === 1 ? 'GPS screenshot' : `GPS screenshots (${job.gps.length})`)}${job.gps.map((photo, i) =>
        `<img src="${escapeHtml(imageSrc('gps', photo))}" alt="GPS screenshot ${i + 1}" width="${gpsWidth(job)}" style="width:${gpsWidth(job)}px;max-width:${job.gps.length === 1 ? 100 : 46}%;height:auto;border:1px solid ${LINE};border-radius:8px;margin:0 6px 6px 0;vertical-align:top;">`).join('')}` : ''}
    </td></tr></table>
  </td></tr>`

  const sheetsHtml = sheets.map(({ photo, jobs: owners }) => `<tr><td style="padding:4px 16px 0;">
    ${label(`Payroll report · ${list(owners.map(heading))}`)}
    <img src="${escapeHtml(imageSrc('sheet', photo))}" alt="Payroll report showing ${escapeHtml(list(owners.map(heading)))}" width="552" style="width:100%;max-width:552px;height:auto;border:1px solid ${LINE};border-radius:8px;display:block;">
  </td></tr>`).join('')

  const signature = [sender.name, sender.businessName, sender.email].filter((line): line is string => Boolean(line))
  const html = emailDocument({
    lang: 'en', subject, stripe: holiday ? HOLIDAY_STRIPE : [company.color],
    rows: `<tr><td style="padding:24px 16px 0;">
    <div style="font-size:12px;letter-spacing:.06em;text-transform:uppercase;color:${MUTED};">Pay review request</div>
    <div style="font-size:24px;font-weight:700;margin-top:4px;">${holidayIcon(holiday)}Ticket #${ticket}</div>
    <div style="font-size:14px;color:${MUTED};margin-top:4px;">${escapeHtml(company.name)}${missing > 0 ? ` · ${escapeHtml(money(missing))} missing` : ''}</div>
  </td></tr>
  ${openingHtml(opening, recipientPhoto ? imageSrc('recipient', recipientPhoto) : null)}
  ${jobs.map(jobHtml).join('')}
  ${sheetsHtml}
  <tr><td style="padding:20px 16px 0;font-size:14px;line-height:1.6;">${htmlLines(closing)}<br><b>${escapeHtml(sender.name)}</b>${signature.slice(1).map(line => `<br>${escapeHtml(line)}`).join('')}</td></tr>
  <tr><td style="padding:20px 16px;font-size:12px;color:${MUTED};line-height:1.5;">Sent with Meditron on behalf of ${escapeHtml(sender.label)}.</td></tr>`,
  })

  // ── Solo texto ──
  const amounts = (value: ReviewRow['due']) => (value === null ? '-' : `${money(value.amount)}${value.detail ? ` (${value.detail})` : ''}`)
  const textJob = (job: ReviewEmailJob) => {
    const own = sumParts(job.parts)
    const short = reviewMissing([job])
    return [
      `${heading(job).toUpperCase()} - ${longDate(job.date)}`,
      ...job.faults.map(fault => faultSentence(job, fault)).map(({ title, text }) => `* ${title}: ${text}`),
      ...(job.reviewed ? [
        '',
        ...reviewRows(job).map(row => `  ${row.name}: paid ${amounts(row.paid)}; correct pay ${amounts(row.due)}`),
        `  Trip Total: paid ${money(own)}; correct pay ${money(round2(own + short))}`,
        ...(short > 0 ? [`  Amount missing: ${money(short)}`] : []),
      ] : []),
      '',
      ...jobRows(job).map(([name, value]) => `  ${name}: ${value}`),
    ].join('\n')
  }
  const text = [
    `Ticket #${ticket}`, '', opening, '',
    jobs.map(textJob).join('\n\n'), '',
    ...(files.length > 0 ? [`Attached: ${files.map(file => file.filename).join(', ')}`, ''] : []),
    closing, ...signature,
  ].join('\n')

  return { subject, html, text, attachments, missing }
}
