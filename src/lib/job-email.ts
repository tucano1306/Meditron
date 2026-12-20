// Envío de uno o varios trabajos por correo (p. ej. a la oficina para que lo
// revisen), en cualquier momento: toda la información del trabajo y las
// capturas del GPS, que se ven en el correo y van adjuntas.

import { prisma } from './prisma'
import { escapeHtml, formatKeyLong, formatKeyShort, formatTime12, hoursDecimal, money } from './report-format'
import { formatHM, formatMiles, formatRange, formatTripMinutes } from './display'
import { JOB_EXTRAS, jobTotal, methodLabel, vehicleLabel } from './payment-jobs'
import { round2 } from './job-pay'
import { isUnpaid, type PayFault } from './pay-faults'
import type { ReportIdentity } from './report-identity'
import { getFloridaDateComponents } from './utils'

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

interface EmailPhoto {
  id: string
  mimeType: string
  data: Buffer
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
  trip: { from: string | null; to: string | null; miles: number | null; minutes: number | null; roundTrip: boolean } | null
  photos: EmailPhoto[]
  /** Se pide revisar el pago: lo que pagaron frente a lo acordado */
  review?: readonly PayFault[]
}

const SERVICE_LABELS: Record<string, string> = { hourly: 'Hourly', 'point-to-point': 'Point to Point' }

const dateKey = (date: Date) => date.toISOString().slice(0, 10)

function timeRange(start: Date, end: Date | null): string {
  return `${formatTime12(start)} → ${end ? formatTime12(end) : 'en curso'}`
}

function tripOf(entry: {
  tripFrom: string | null; tripTo: string | null; tripMiles: number | null; tripMinutes: number | null; tripRoundTrip: boolean
}): EmailJob['trip'] {
  const has = entry.tripFrom || entry.tripTo || entry.tripMiles != null || entry.tripMinutes != null
  return has
    ? { from: entry.tripFrom, to: entry.tripTo, miles: entry.tripMiles, minutes: entry.tripMinutes, roundTrip: entry.tripRoundTrip }
    : null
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
  const photos = await photosByJob(userId, kind, ids)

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
      if (e.drivePay > 0) rows.push(['Driving time', `${e.driveHours > 0 ? `${e.driveHours.toFixed(2)} h · ` : ''}${money(e.drivePay)}`])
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
        trip: tripOf(e),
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
      trip: tripOf(j),
      photos: photos.get(j.id) ?? [],
    }
  })
}

/** Lo que hace falta para encontrar el trabajo en la oficina; la nota y las capturas, si lo que falta es driving time */
const REVIEW_ROWS = new Set(['Vehículo', 'Horas trabajadas', 'Pago de la compañía'])

/** El trabajo como va en el correo que pide revisar su pago */
export function reviewJob(job: EmailJob, review: readonly PayFault[]): EmailJob {
  const drive = review.some(fault => fault.kind === 'drive')
  return { ...job, review, rows: job.rows.filter(([label]) => REVIEW_ROWS.has(label)), ...(drive ? {} : { note: null, trip: null, photos: [] }) }
}

const paidText = (fault: PayFault) => (isUnpaid(fault) ? 'Sin pagar' : fault.paid)
const missingOf = (job: EmailJob) => round2((job.review ?? []).reduce((sum, fault) => sum + fault.missing, 0))

/** Bytes de todas las capturas (para no pasarse del límite del correo) */
export function attachmentBytes(jobs: EmailJob[]): number {
  return jobs.reduce((sum, job) => sum + job.photos.reduce((s, p) => s + p.data.length, 0), 0)
}

/** Enlace a Google Maps con la ruta (A → B, o A → B → A si es de ida y vuelta) */
function mapsUrl(from: string, to: string, roundTrip: boolean): string {
  const params = new URLSearchParams(roundTrip
    ? { api: '1', origin: from, destination: from, waypoints: to, travelmode: 'driving' }
    : { api: '1', origin: from, destination: to, travelmode: 'driving' })
  return `https://www.google.com/maps/dir/?${params.toString()}`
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

const EXTENSIONS: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }

interface Sender extends ReportIdentity {
  email: string
}

const INK = '#37352f'
const MUTED = '#787774'
const LINE = '#e9e9e7'

/** Asunto, cuerpo (HTML y texto) y adjuntos del correo */
export function buildJobsEmail(jobs: EmailJob[], sender: Sender, message: string | null) {
  const companies = [...new Map(jobs.filter(j => j.company).map(j => [j.company!.id, j.company!])).values()]
  const company = companies.length === 1 && jobs.every(j => j.company) ? companies[0] : null
  const single = jobs.length === 1
  const first = jobs[0]
  const last = jobs[jobs.length - 1]
  const when = single || first.date === last.date
    ? `${formatKeyShort(first.date)} ${first.date.slice(0, 4)}`
    : `${formatRange(first.date, last.date)} ${last.date.slice(0, 4)}`
  const what = single ? jobHeading(first) : `${jobs.length} trabajos`
  const isReview = jobs.some(job => job.review)
  const subject = [isReview ? 'Revisión de pago' : null, what, company?.name, when, sender.label].filter(Boolean).join(' · ')

  // Adjuntos: cada captura con un id para mostrarla dentro del correo
  const attachments: { filename: string; content: Buffer; contentType: string; cid: string }[] = []
  const cids = new Map<string, string>()
  for (const job of jobs) {
    job.photos.forEach((photo, i) => {
      const cid = `captura-${photo.id}@meditron`
      cids.set(photo.id, cid)
      attachments.push({
        filename: `${fileStem(job)}-captura-${i + 1}.${EXTENSIONS[photo.mimeType] ?? 'jpg'}`,
        content: photo.data,
        contentType: photo.mimeType,
        cid,
      })
    })
  }

  const row = ([label, value]: [string, string]) =>
    `<tr><td style="padding:6px 0;border-bottom:1px solid ${LINE};color:${MUTED};font-size:13px;width:42%;vertical-align:top;">${escapeHtml(label)}</td><td style="padding:6px 0;border-bottom:1px solid ${LINE};font-size:14px;font-weight:600;vertical-align:top;">${escapeHtml(value)}</td></tr>`
  const lines = (text: string) => escapeHtml(text).replaceAll('\n', '<br>')

  const tripHtml = (trip: NonNullable<EmailJob['trip']>) => {
    const stops: [string, string | null][] = [['Recogida (A)', trip.from], ['Destino (B)', trip.to]]
    if (trip.roundTrip) stops.push(['Regreso a la recogida', trip.from])
    const numbers = [
      trip.miles == null ? null : formatMiles(trip.miles),
      trip.minutes == null ? null : formatTripMinutes(trip.minutes),
    ].filter(Boolean).join(' · ')
    const link = trip.from && trip.to
      ? `<div style="margin-top:8px;"><a href="${escapeHtml(mapsUrl(trip.from, trip.to, trip.roundTrip))}" style="color:${INK};font-size:13px;font-weight:600;">Ver ruta en Google Maps</a></div>`
      : ''
    return `<div style="margin-top:14px;padding:12px 14px;border-radius:10px;background:#f7f7f5;">
      <div style="font-size:12px;text-transform:uppercase;letter-spacing:.05em;color:${MUTED};margin-bottom:6px;">Viaje${trip.roundTrip ? ' · ida y vuelta' : ''}</div>
      ${stops.map(([label, place]) => `<div style="font-size:13px;color:${MUTED};margin-top:4px;">${escapeHtml(label)}</div><div style="font-size:14px;font-weight:600;">${escapeHtml(place || '—')}</div>`).join('')}
      ${numbers ? `<div style="font-size:15px;font-weight:700;margin-top:10px;">${escapeHtml(numbers)}${trip.roundTrip ? ` <span style="font-size:12px;font-weight:400;color:${MUTED};">(ida y vuelta)</span>` : ''}</div>` : ''}
      ${link}
    </div>`
  }

  const photosHtml = (job: EmailJob) => job.photos.length === 0 ? '' : `<div style="margin-top:14px;">
      <div style="font-size:12px;text-transform:uppercase;letter-spacing:.05em;color:${MUTED};margin-bottom:6px;">Capturas del GPS (${job.photos.length})</div>
      ${job.photos.map((photo, i) => `<img src="cid:${cids.get(photo.id)}" alt="Captura del GPS ${i + 1}" width="170" style="width:170px;max-width:46%;height:auto;border:1px solid ${LINE};border-radius:8px;margin:0 6px 6px 0;vertical-align:top;">`).join('')}
    </div>`

  const reviewHtml = (job: EmailJob) => {
    if (!job.review) return ''
    const detail = (label: string, value: string) => `<div style="font-size:13px;line-height:1.5;"><span style="color:${MUTED};">${escapeHtml(label)}:</span> ${escapeHtml(value)}</div>`
    const amount = (value: number) => `<td style="padding:10px 12px;font-size:14px;font-weight:700;text-align:right;vertical-align:top;white-space:nowrap;border-bottom:1px solid ${LINE};">${escapeHtml(money(value))}</td>`
    const faults = job.review.map(fault =>
      `<tr><td style="padding:10px 12px;border-bottom:1px solid ${LINE};"><div style="font-size:14px;font-weight:700;">${escapeHtml(fault.name)}</div>${detail('Pagado', paidText(fault))}${detail('Acordado', fault.due)}</td>${amount(fault.missing)}</tr>`)
    return `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;margin-top:14px;background:#f7f7f5;">
      ${faults.join('')}
      <tr><td style="padding:10px 12px;font-size:14px;font-weight:700;">Diferencia</td>${amount(missingOf(job))}</tr>
    </table>`
  }

  const jobHtml = (job: EmailJob) => `<tr><td style="padding:16px 28px 0;">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border:1px solid ${LINE};border-radius:12px;">
      <tr><td style="padding:14px 16px;">
        <div style="font-size:17px;font-weight:700;">${escapeHtml(jobHeading(job))}</div>
        <div style="font-size:13px;color:${MUTED};margin-top:2px;">${escapeHtml(`${formatKeyLong(job.date)} · ${timeRange(job.startTime, job.endTime)}`)}</div>
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;margin-top:10px;">${job.rows.map(row).join('')}</table>
        ${reviewHtml(job)}
        ${job.note ? `<div style="margin-top:12px;font-size:13px;color:${MUTED};">Nota</div><div style="font-size:14px;line-height:1.5;">${lines(job.note)}</div>` : ''}
        ${job.trip ? tripHtml(job.trip) : ''}
        ${photosHtml(job)}
      </td></tr>
    </table>
  </td></tr>`

  const photoCount = attachments.length
  const missing = round2(jobs.reduce((sum, job) => sum + missingOf(job), 0))
  const intro = isReview
    ? `Hola, ${sender.label} solicita revisar el pago de ${single ? 'este trabajo' : `estos ${jobs.length} trabajos`}. Según lo acordado, la diferencia es de ${money(missing)}. Abajo está el detalle de ${single ? 'lo pagado y lo acordado' : 'cada uno'}.`
    : single
    ? `Hola, ${sender.label} te envía este trabajo con toda su información${photoCount ? ' y las capturas del GPS' : ''}.`
    : `Hola, ${sender.label} te envía estos ${jobs.length} trabajos con toda su información${photoCount ? ' y las capturas del GPS' : ''}.`

  const html = `<!doctype html>
<html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(subject)}</title></head><body style="margin:0;padding:0;background:#f7f7f5;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;color:${INK};">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f7f7f5;padding:24px 12px;"><tr><td align="center">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:600px;background:#ffffff;border-radius:12px;overflow:hidden;border:1px solid ${LINE};">
  <tr><td style="height:6px;background:${escapeHtml(company?.color ?? INK)};"></td></tr>
  <tr><td style="padding:24px 28px 4px;">
    <div style="font-size:12px;letter-spacing:.06em;text-transform:uppercase;color:${MUTED};">${single ? 'Trabajo' : `${jobs.length} trabajos`}</div>
    <div style="font-size:24px;font-weight:700;margin-top:4px;">${escapeHtml(company?.name ?? sender.label)}</div>
    <div style="font-size:14px;color:${MUTED};margin-top:4px;">${escapeHtml(single ? formatKeyLong(first.date) : when)}</div>
  </td></tr>
  <tr><td style="padding:12px 28px 0;font-size:14px;line-height:1.55;">${escapeHtml(intro)}</td></tr>
  ${message ? `<tr><td style="padding:14px 28px 0;">
    <div style="border-left:4px solid ${INK};background:#f7f7f5;border-radius:6px;padding:12px 14px;">
      <div style="font-size:12px;color:${MUTED};margin-bottom:4px;">Mensaje de ${escapeHtml(sender.name)}</div>
      <div style="font-size:14px;line-height:1.55;">${lines(message)}</div>
    </div>
  </td></tr>` : ''}
  ${jobs.map(jobHtml).join('')}
  <tr><td style="padding:24px 28px;font-size:12px;color:${MUTED};line-height:1.5;">
    ${photoCount ? `Las capturas del GPS también van adjuntas (${photoCount}). ` : ''}Enviado por ${escapeHtml(sender.label)} (${escapeHtml(sender.email)}) con Meditron. Si respondes a este correo, le llega a ${escapeHtml(sender.name)}.
  </td></tr>
</table>
</td></tr></table>
</body></html>`

  const textJob = (job: EmailJob) => [
    `${jobHeading(job)} — ${formatKeyLong(job.date)}`,
    ...job.rows.map(([label, value]) => `  ${label}: ${value}`),
    ...(job.review ?? []).map(fault => `  ${fault.name}: pagado: ${paidText(fault)}; acordado: ${fault.due}; diferencia: ${money(fault.missing)}`),
    ...(job.note ? [`  Nota: ${job.note}`] : []),
    ...(job.trip
      ? [
          `  Viaje${job.trip.roundTrip ? ' (ida y vuelta)' : ''}: ${job.trip.from ?? '—'} → ${job.trip.to ?? '—'}${job.trip.roundTrip ? ` → ${job.trip.from ?? '—'}` : ''}`,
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
