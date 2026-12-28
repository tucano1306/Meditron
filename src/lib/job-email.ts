// Envío de uno o varios trabajos por correo (p. ej. a la oficina para que lo
// revisen), en cualquier momento: toda la información del trabajo y las
// capturas del GPS, que se ven en el correo y van adjuntas.

import { prisma } from './prisma'
import { attachment, emailDocument, htmlLines, INK, LINE, mapsUrl, MUTED, SOFT, type EmailAttachment, type EmailPhoto } from './email-html'
import { escapeHtml, formatKeyLong, formatKeyShort, formatTime12, hoursDecimal, money } from './report-format'
import { formatDecimalHours, formatHM, formatMiles, formatRange, formatTripMinutes } from './display'
import { JOB_EXTRAS, jobTotal, methodLabel, vehicleLabel } from './payment-jobs'
import type { ReportIdentity } from './report-identity'
import { getFloridaDateComponents } from './utils'
import { HOLIDAY_STRIPE, holidayIcon, type Holiday } from './holiday'
import { stopLabels, stopPlaces, type RouteStop } from './route-stops'
import { tripStopsByEntry } from './trip-stops-store'

export type JobEmailKind = 'hourly' | 'payment'

/** Trabajos por correo (las capturas pesan) */
export const MAX_JOBS_PER_EMAIL = 20
/** Tope de las capturas adjuntas: Gmail acepta hasta 25 MB por correo */
export const MAX_ATTACHMENT_BYTES = 20 * 1024 * 1024
/** Largo máximo del mensaje para la oficina */
export const MAX_EMAIL_MESSAGE = 1000

export function isJobEmailKind(value: unknown): value is JobEmailKind {
  return value === 'hourly' || value === 'payment'
}

/** Un trabajo listo para el correo, sea de Por Hora o de Por Pago */
export interface EmailJob {
  id: string
  /** YYYY-MM-DD */
  date: string
  startTime: Date
  endTime: Date | null
  jobNumber: string | null
  company: { id: string; name: string; color: string } | null
  /** Datos del trabajo en orden: [etiqueta, valor] */
  rows: [string, string][]
  /** Nota o comentario (varias líneas) */
  note: string | null
  trip: EmailTrip | null
  photos: EmailPhoto[]
}

export interface EmailTrip {
  from: string | null
  to: string | null
  miles: number | null
  minutes: number | null
  roundTrip: boolean
  /** Las paradas extra (ST) y esperas (WT) de la hoja del viaje, si vino de un correo */
  stops: RouteStop[]
}

const SERVICE_LABELS: Record<string, string> = { hourly: 'Hourly', 'point-to-point': 'Point to Point' }

const dateKey = (date: Date) => date.toISOString().slice(0, 10)

function timeRange(start: Date, end: Date | null): string {
  return `${formatTime12(start)} → ${end ? formatTime12(end) : 'en curso'}`
}

export function tripOf(entry: {
  tripFrom: string | null; tripTo: string | null; tripMiles: number | null; tripMinutes: number | null; tripRoundTrip: boolean
}, stops: readonly RouteStop[] = []): EmailTrip | null {
  const has = entry.tripFrom || entry.tripTo || entry.tripMiles != null || entry.tripMinutes != null || stops.length > 0
  return has
    ? { from: entry.tripFrom, to: entry.tripTo, miles: entry.tripMiles, minutes: entry.tripMinutes, roundTrip: entry.tripRoundTrip, stops: [...stops] }
    : null
}

/** "A → Parada extra → B" para el texto del correo */
export function tripLine(trip: EmailTrip): string {
  const places = [trip.from ?? '—', ...stopPlaces(trip.stops), trip.to ?? '—']
  if (trip.roundTrip) places.push(trip.from ?? '—')
  return places.join(' → ')
}

/** Las capturas de cada trabajo, en el orden en que se subieron */
async function photosByJob(userId: string, kind: JobEmailKind, ids: string[]): Promise<Map<string, EmailPhoto[]>> {
  const photos = await prisma.tripPhoto.findMany({
    where: kind === 'hourly' ? { userId, entryId: { in: ids } } : { userId, paymentEntryId: { in: ids } },
    orderBy: { createdAt: 'asc' },
    select: { id: true, mimeType: true, data: true, entryId: true, paymentEntryId: true },
  })
  const byJob = new Map<string, EmailPhoto[]>()
  for (const photo of photos) {
    const jobId = (kind === 'hourly' ? photo.entryId : photo.paymentEntryId) as string
    const list = byJob.get(jobId) ?? []
    list.push({ id: photo.id, mimeType: photo.mimeType, data: Buffer.from(photo.data) })
    byJob.set(jobId, list)
  }
  return byJob
}

/**
 * Los trabajos del usuario con esos ids, ordenados por hora de inicio. Si
 * alguno no existe o no es suyo, no viene (quien llama compara la cantidad).
 */
export async function loadEmailJobs(userId: string, kind: JobEmailKind, ids: string[]): Promise<EmailJob[]> {
  const [photos, stops] = await Promise.all([photosByJob(userId, kind, ids), tripStopsByEntry(userId, kind, ids)])

  if (kind === 'hourly') {
    const entries = await prisma.timeEntry.findMany({
      where: { userId, id: { in: ids } },
      include: { company: { select: { id: true, name: true, color: true } } },
      orderBy: { startTime: 'asc' },
    })
    return entries.map(e => {
      const rows: [string, string][] = []
      if (e.company) rows.push(['Compañía', e.company.name])
      rows.push(['Fecha', formatKeyLong(dateKey(e.date))], ['Horario', timeRange(e.startTime, e.endTime)])
      if (e.duration != null) rows.push(['Horas trabajadas', `${formatHM(e.duration)} (${hoursDecimal(e.duration)} h)`])
      if ((e.breakSeconds ?? 0) > 0) rows.push(['Break sin pago', `${Math.round((e.breakSeconds ?? 0) / 60)} min (ya descontado)`])
      if (e.jobNumber) rows.push(['Trabajo #', e.jobNumber])
      const vehicle = vehicleLabel(e.vehicle)
      if (vehicle) rows.push(['Vehículo', vehicle])
      if (e.serviceType) rows.push(['Servicio', SERVICE_LABELS[e.serviceType] ?? e.serviceType])
      if ((e.guaranteePay ?? 0) > 0) rows.push(['Garantía de horas', money(e.guaranteePay ?? 0)])
      if (e.drivePay > 0) rows.push(['Driving time', `${e.driveHours > 0 ? `${formatDecimalHours(e.driveHours)} · ` : ''}${money(e.drivePay)}`])
      if (e.gratuity > 0) rows.push(['Propina de la compañía', money(e.gratuity)])
      if (e.calculatedAmount != null) rows.push(['Monto calculado', money(e.calculatedAmount)])
      if (e.paidAmount != null) rows.push(['Pago de la compañía', money(e.paidAmount)])
      if (e.correctionPending && e.correctionNote) rows.push(['Corrección pendiente', e.correctionNote])
      return {
        id: e.id,
        date: dateKey(e.date),
        startTime: e.startTime,
        endTime: e.endTime,
        jobNumber: e.jobNumber,
        company: e.company,
        rows,
        note: e.observation?.trim() || null,
        trip: tripOf(e, stops.get(e.id)),
        photos: photos.get(e.id) ?? [],
      }
    })
  }

  const jobs = await prisma.paymentEntry.findMany({
    where: { userId, id: { in: ids } },
    include: { company: { select: { id: true, name: true, color: true } } },
    orderBy: { startTime: 'asc' },
  })
  return jobs.map(j => {
    const rows: [string, string][] = []
    if (j.company) rows.push(['Compañía', j.amountAuto ? `${j.company.name} (paga por día)` : j.company.name])
    rows.push(['Fecha', formatKeyLong(dateKey(j.date))], ['Horario', timeRange(j.startTime, j.endTime)])
    if (j.duration != null) rows.push(['Duración', `${formatHM(j.duration)} (${hoursDecimal(j.duration)} h)`])
    if (j.client) rows.push([j.company ? 'Descripción' : 'Cliente', j.client])
    if (j.jobNumber) rows.push(['Trabajo #', j.jobNumber])
    const vehicle = vehicleLabel(j.vehicle)
    if (vehicle) rows.push(['Vehículo', vehicle])
    const amount = j.amount ?? 0
    const tip = j.tip ?? 0
    rows.push([j.amountAuto ? 'Pago del día' : 'Pago', money(amount)])
    if (tip > 0) rows.push(['Propina', money(tip)])
    for (const extra of JOB_EXTRAS) if (j[extra.key] > 0) rows.push([extra.label, money(j[extra.key])])
    const total = jobTotal({ amount, tip, tolls: j.tolls, parking: j.parking, misc: j.misc })
    if (total !== amount) rows.push(['Total', money(total)])
    const method = methodLabel(j.paymentMethod)
    if (method) rows.push(['Método de pago', method])
    rows.push(['Cobro', j.paymentStatus === 'pending' ? 'Por cobrar' : j.paidAt ? `Cobrado (${formatKeyShort(dateKey(j.paidAt))})` : 'Cobrado'])
    return {
      id: j.id,
      date: dateKey(j.date),
      startTime: j.startTime,
      endTime: j.endTime,
      jobNumber: j.jobNumber,
      company: j.company,
      rows,
      note: j.notes?.trim() || null,
      trip: tripOf(j, stops.get(j.id)),
      photos: photos.get(j.id) ?? [],
    }
  })
}

/** Bytes de todas las capturas (para no pasarse del límite del correo) */
export function attachmentBytes(jobs: EmailJob[]): number {
  return jobs.reduce((sum, job) => sum + job.photos.reduce((s, p) => s + p.data.length, 0), 0)
}

function jobHeading(job: EmailJob): string {
  return job.jobNumber ? `Trabajo #${job.jobNumber}` : 'Trabajo'
}

/** "trabajo-123456" o "trabajo-2026-11-29-0625" para los nombres de los adjuntos */
function fileStem(job: EmailJob): string {
  const safe = (job.jobNumber ?? '').replaceAll(/[^A-Za-z0-9-]+/g, '').slice(0, 30)
  if (safe) return `trabajo-${safe}`
  const { hour, minute } = getFloridaDateComponents(job.startTime)
  return `trabajo-${job.date}-${String(hour % 24).padStart(2, '0')}${String(minute).padStart(2, '0')}`
}

interface Sender extends ReportIdentity {
  email: string
}

interface JobsEmailOptions {
  /** En diciembre lleva los mismos detalles navideños que el correo de revisión */
  holiday?: Holiday | null
  /** De dónde sale cada captura: en el correo va adjunta (cid) y en la vista previa, de la app */
  imageSrc?: (photo: EmailPhoto) => string
}

/** Asunto, cuerpo (HTML y texto) y adjuntos del correo */
export function buildJobsEmail(jobs: EmailJob[], sender: Sender, message: string | null, { holiday = null, imageSrc }: JobsEmailOptions = {}) {
  const companies = [...new Map(jobs.filter(j => j.company).map(j => [j.company!.id, j.company!])).values()]
  const company = companies.length === 1 && jobs.every(j => j.company) ? companies[0] : null
  const single = jobs.length === 1
  const first = jobs[0]
  const last = jobs[jobs.length - 1]
  const when = single || first.date === last.date
    ? `${formatKeyShort(first.date)} ${first.date.slice(0, 4)}`
    : `${formatRange(first.date, last.date)} ${last.date.slice(0, 4)}`
  const what = single ? jobHeading(first) : `${jobs.length} trabajos`
  const subject = [what, company?.name, when, sender.label].filter(Boolean).join(' · ')

  // Adjuntos: cada captura con un id para mostrarla dentro del correo
  const attachments: EmailAttachment[] = []
  const cids = new Map<string, string>()
  for (const job of jobs) {
    job.photos.forEach((photo, i) => {
      const cid = `captura-${photo.id}@meditron`
      cids.set(photo.id, cid)
      attachments.push(attachment(photo, `${fileStem(job)}-captura-${i + 1}`, cid))
    })
  }

  const row = ([label, value]: [string, string]) =>
    `<tr><td style="padding:6px 0;border-bottom:1px solid ${LINE};color:${MUTED};font-size:13px;width:42%;vertical-align:top;">${escapeHtml(label)}</td><td style="padding:6px 0;border-bottom:1px solid ${LINE};font-size:14px;font-weight:600;vertical-align:top;">${escapeHtml(value)}</td></tr>`

  const tripHtml = (trip: EmailTrip) => {
    const labels = stopLabels(trip.stops)
    const stops: [string, string | null][] = [
      ['Recogida (A)', trip.from],
      ...trip.stops.map((stop, i): [string, string] => [labels[i], stop.place]),
      ['Destino (B)', trip.to],
    ]
    if (trip.roundTrip) stops.push(['Regreso a la recogida', trip.from])
    const numbers = [
      trip.miles == null ? null : formatMiles(trip.miles),
      trip.minutes == null ? null : formatTripMinutes(trip.minutes),
    ].filter(Boolean).join(' · ')
    const link = trip.from && trip.to
      ? `<div style="margin-top:8px;"><a href="${escapeHtml(mapsUrl(trip.from, trip.to, trip.roundTrip, stopPlaces(trip.stops)))}" style="color:${INK};font-size:13px;font-weight:600;">Ver ruta en Google Maps</a></div>`
      : ''
    return `<div style="margin-top:14px;padding:12px 14px;border-radius:10px;background:${SOFT};">
      <div style="font-size:12px;text-transform:uppercase;letter-spacing:.05em;color:${MUTED};margin-bottom:6px;">Viaje${trip.roundTrip ? ' · ida y vuelta' : ''}</div>
      ${stops.map(([label, place]) => `<div style="font-size:13px;color:${MUTED};margin-top:4px;">${escapeHtml(label)}</div><div style="font-size:14px;font-weight:600;">${escapeHtml(place || '—')}</div>`).join('')}
      ${numbers ? `<div style="font-size:15px;font-weight:700;margin-top:10px;">${escapeHtml(numbers)}${trip.roundTrip ? ` <span style="font-size:12px;font-weight:400;color:${MUTED};">(ida y vuelta)</span>` : ''}</div>` : ''}
      ${link}
    </div>`
  }

  const photosHtml = (job: EmailJob) => job.photos.length === 0 ? '' : `<div style="margin-top:14px;">
      <div style="font-size:12px;text-transform:uppercase;letter-spacing:.05em;color:${MUTED};margin-bottom:6px;">Capturas del GPS (${job.photos.length})</div>
      ${job.photos.map((photo, i) => `<img src="${escapeHtml(imageSrc ? imageSrc(photo) : `cid:${cids.get(photo.id)}`)}" alt="Captura del GPS ${i + 1}" width="170" style="width:170px;max-width:46%;height:auto;border:1px solid ${LINE};border-radius:8px;margin:0 6px 6px 0;vertical-align:top;">`).join('')}
    </div>`

  const jobHtml = (job: EmailJob) => `<tr><td style="padding:16px 28px 0;">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border:1px solid ${LINE};border-radius:12px;">
      <tr><td style="padding:14px 16px;">
        <div style="font-size:17px;font-weight:700;">${escapeHtml(jobHeading(job))}</div>
        <div style="font-size:13px;color:${MUTED};margin-top:2px;">${escapeHtml(`${formatKeyLong(job.date)} · ${timeRange(job.startTime, job.endTime)}`)}</div>
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;margin-top:10px;">${job.rows.map(row).join('')}</table>
        ${job.note ? `<div style="margin-top:12px;font-size:13px;color:${MUTED};">Nota</div><div style="font-size:14px;line-height:1.5;">${htmlLines(job.note)}</div>` : ''}
        ${job.trip ? tripHtml(job.trip) : ''}
        ${photosHtml(job)}
      </td></tr>
    </table>
  </td></tr>`

  const photoCount = attachments.length
  const intro = single
    ? `Hola, ${sender.label} te envía este trabajo con toda su información${photoCount ? ' y las capturas del GPS' : ''}.`
    : `Hola, ${sender.label} te envía estos ${jobs.length} trabajos con toda su información${photoCount ? ' y las capturas del GPS' : ''}.`

  const html = emailDocument({
    lang: 'es', subject, stripe: holiday ? HOLIDAY_STRIPE : [company?.color ?? INK],
    rows: `<tr><td style="padding:24px 28px 4px;">
    <div style="font-size:12px;letter-spacing:.06em;text-transform:uppercase;color:${MUTED};">${single ? 'Trabajo' : `${jobs.length} trabajos`}</div>
    <div style="font-size:24px;font-weight:700;margin-top:4px;">${holidayIcon(holiday)}${escapeHtml(company?.name ?? sender.label)}</div>
    <div style="font-size:14px;color:${MUTED};margin-top:4px;">${escapeHtml(single ? formatKeyLong(first.date) : when)}</div>
  </td></tr>
  <tr><td style="padding:12px 28px 0;font-size:14px;line-height:1.55;">${escapeHtml(intro)}</td></tr>
  ${message ? `<tr><td style="padding:14px 28px 0;">
    <div style="border-left:4px solid ${INK};background:${SOFT};border-radius:6px;padding:12px 14px;">
      <div style="font-size:12px;color:${MUTED};margin-bottom:4px;">Mensaje de ${escapeHtml(sender.name)}</div>
      <div style="font-size:14px;line-height:1.55;">${htmlLines(message)}</div>
    </div>
  </td></tr>` : ''}
  ${jobs.map(jobHtml).join('')}
  <tr><td style="padding:24px 28px;font-size:12px;color:${MUTED};line-height:1.5;">
    ${photoCount ? `Las capturas del GPS también van adjuntas (${photoCount}). ` : ''}Enviado por ${escapeHtml(sender.label)} (${escapeHtml(sender.email)}) con Meditron. Si respondes a este correo, le llega a ${escapeHtml(sender.name)}.
  </td></tr>`,
  })

  const textJob = (job: EmailJob) => [
    `${jobHeading(job)} — ${formatKeyLong(job.date)}`,
    ...job.rows.map(([label, value]) => `  ${label}: ${value}`),
    ...(job.note ? [`  Nota: ${job.note}`] : []),
    ...(job.trip
      ? [
          `  Viaje${job.trip.roundTrip ? ' (ida y vuelta)' : ''}: ${tripLine(job.trip)}`,
          ...(job.trip.miles != null || job.trip.minutes != null
            ? [`  ${[job.trip.miles == null ? null : formatMiles(job.trip.miles), job.trip.minutes == null ? null : formatTripMinutes(job.trip.minutes)].filter(Boolean).join(' · ')}`]
            : []),
        ]
      : []),
    ...(job.photos.length ? [`  Capturas del GPS adjuntas: ${job.photos.length}`] : []),
  ].join('\n')

  const text = [
    subject,
    '',
    intro,
    ...(message ? ['', `Mensaje de ${sender.name}:`, message] : []),
    '',
    ...jobs.map(textJob).join('\n\n').split('\n'),
    '',
    `Enviado por ${sender.label} (${sender.email}) con Meditron.`,
  ].join('\n')

  return { subject, html, text, attachments }
}
