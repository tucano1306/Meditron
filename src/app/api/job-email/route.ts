import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { validateSession } from '@/lib/auth-utils'
import { parseEmailList, splitEmails } from '@/lib/company-input'
import { isEmailConfigured, sendMail } from '@/lib/mailer'
import { countHits, recordHit } from '@/lib/rate-limit'
import { reportIdentity } from '@/lib/report-identity'
import { formatKeyShort, formatTime12, money } from '@/lib/report-format'
import { formatHM } from '@/lib/display'
import { jobTotal } from '@/lib/payment-jobs'
import { getUserCompany } from '@/lib/company-store'
import { FAULT_KINDS, type FaultKind } from '@/lib/pay-faults'
import { holidayOn } from '@/lib/holiday'
import { intInRange, type Result } from '@/lib/input'
import { MAX_TICKET, OTHER_MAX_MISSING, OTHER_TEXT_LIMIT, REVIEW_TEXT_KEYS, REVIEW_TEXT_LIMITS, type OtherFault, type ReviewRequest, type ReviewTexts } from '@/lib/reviewed-pay'
import { noteReviewAsked } from '@/lib/reviewed-store'
import { toEnglish } from '@/lib/english-text'
import { buildReviewEmail, reviewBytes, reviewTexts, type ReviewSender } from '@/lib/review-email'
import { releaseTicket, reserveTicket, ticketCount, ticketSent, ticketUse } from '@/lib/review-tickets'
import { loadReviewJobs } from '@/lib/review-email-store'
import { parseRecipientPhoto, RECIPIENT_PHOTO_ERROR } from '@/lib/recipient-photo'
import {
  attachmentBytes, buildJobsEmail, isJobEmailKind, loadEmailJobs,
  MAX_ATTACHMENT_BYTES, MAX_EMAIL_MESSAGE, MAX_JOBS_PER_EMAIL, type JobEmailKind,
} from '@/lib/job-email'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 60

/** Correos de trabajos por usuario cada 24 horas (evita usar la app para spam) */
const MAX_SENDS_PER_DAY = 30
const DAY_MS = 24 * 3600 * 1000
/** Trabajos que se ofrecen para agregar al correo: los de la misma compañía de estos días */
const CANDIDATE_DAYS = 45
const MAX_CANDIDATES = 60

const dateKey = (date: Date) => date.toISOString().slice(0, 10)

/** `other: { text, missing, english? }`: lo que escribiste tú. undefined: no hay; null: no es válido */
function parseOther(value: unknown): OtherFault | undefined | null {
  if (value === undefined || value === null) return undefined
  const raw = value as Record<string, unknown>
  const text = typeof raw.text === 'string' ? raw.text.replaceAll('\r\n', '\n').trim() : ''
  const missing = raw.missing === undefined || raw.missing === null || raw.missing === '' ? 0 : Number(raw.missing)
  const english = typeof raw.english === 'string' ? raw.english.trim() : ''
  if (!text || text.length > OTHER_TEXT_LIMIT || english.length > OTHER_TEXT_LIMIT) return null
  if (!Number.isFinite(missing) || missing < 0 || missing > OTHER_MAX_MISSING) return null
  return { text, missing: Math.round(missing * 100) / 100, ...(english ? { english } : {}) }
}

/** `review: [{ jobId, kinds, other? }]`: qué se pide revisar en cada trabajo. null: no es válido */
function parseReview(value: unknown): ReviewRequest[] | null {
  if (!Array.isArray(value) || value.length === 0) return null
  const requests = new Map<string, ReviewRequest>()
  for (const raw of value) {
    const item = raw as Record<string, unknown> | null
    const kinds = Array.isArray(item?.kinds) ? [...new Set(item.kinds)].filter((kind): kind is FaultKind => FAULT_KINDS.some(known => known === kind)) : []
    const other = parseOther(item?.other)
    if (typeof item?.jobId !== 'string' || item.jobId.length > 64 || other === null || (kinds.length === 0 && !other)) return null
    requests.set(item.jobId, { jobId: item.jobId, kinds, ...(other ? { other } : {}) })
  }
  return [...requests.values()]
}

/** Lo que escribiste en "otra cosa", en inglés (si ya vino traducido de la vista previa, se queda así) */
async function englishOthers(userId: string, review: readonly ReviewRequest[]): Promise<{ review: ReviewRequest[]; translated: boolean }> {
  const results = await Promise.all(review.map(async request => {
    if (!request.other || request.other.english) return { request, translated: true }
    const english = await toEnglish(userId, request.other.text, OTHER_TEXT_LIMIT)
    return { request: { ...request, other: { ...request.other, english: english.text } }, translated: english.translated }
  }))
  return { review: results.map(result => result.request), translated: results.every(result => result.translated) }
}

/** `texts: { subject, opening, closing }`: lo que se escribió a mano (vacío o ausente = el texto de la app) */
function parseTexts(value: unknown): Result<Partial<ReviewTexts>> {
  const texts: Partial<ReviewTexts> = {}
  const raw = value && typeof value === 'object' ? value as Record<string, unknown> : {}
  for (const key of REVIEW_TEXT_KEYS) {
    const text = raw[key]
    if (typeof text !== 'string') continue
    // El asunto es una sola línea
    const clean = (key === 'subject' ? text.replaceAll(/\s+/g, ' ') : text.replaceAll('\r\n', '\n')).trim()
    if (clean.length > REVIEW_TEXT_LIMITS[key]) return { ok: false, error: `El ${key === 'subject' ? 'asunto' : 'texto'} puede tener hasta ${REVIEW_TEXT_LIMITS[key]} caracteres` }
    if (clean) texts[key] = clean
  }
  return { ok: true, value: texts }
}

/** Pasa al inglés lo recién escrito; lo demás ya estaba en inglés */
async function englishTexts(userId: string, texts: Partial<ReviewTexts>, written: unknown): Promise<{ texts: Partial<ReviewTexts>; translated: boolean }> {
  const keys = REVIEW_TEXT_KEYS.filter(key => texts[key] !== undefined && Array.isArray(written) && written.includes(key))
  const results = await Promise.all(keys.map(key => toEnglish(userId, texts[key] ?? '', REVIEW_TEXT_LIMITS[key])))
  return {
    texts: { ...texts, ...Object.fromEntries(keys.map((key, i) => [key, results[i].text])) },
    translated: results.every(result => result.translated),
  }
}

interface Candidate {
  id: string
  date: string
  /** "#123456" o la descripción del trabajo */
  title: string
  /** "dom 29 nov · 6:25 AM → 1:35 PM · 7h 10m" */
  detail: string
  photos: number
  emailedAt: Date | null
}

/**
 * Compañía del trabajo y a quién se le mandan sus trabajos (si nunca se envió
 * uno, se propone el correo del reporte semanal), o null si el trabajo no es del usuario
 */
async function jobCompany(userId: string, kind: JobEmailKind, jobId: string) {
  if (kind === 'hourly') {
    const entry = await prisma.timeEntry.findFirst({
      where: { id: jobId, userId },
      select: { date: true, companyId: true, company: { select: { jobEmails: true, reportEmails: true } } },
    })
    return entry && { date: entry.date, companyId: entry.companyId, emails: entry.company?.jobEmails ?? entry.company?.reportEmails ?? null }
  }
  const job = await prisma.paymentEntry.findFirst({
    where: { id: jobId, userId },
    select: { date: true, companyId: true, company: { select: { jobEmails: true } } },
  })
  return job && { date: job.date, companyId: job.companyId, emails: job.company?.jobEmails ?? null }
}

/** Trabajos terminados de la misma compañía alrededor de la fecha del trabajo (el más nuevo primero) */
async function candidatesFor(userId: string, kind: JobEmailKind, companyId: string | null, around: Date): Promise<Candidate[]> {
  const since = new Date(around.getTime() - CANDIDATE_DAYS * DAY_MS)
  const describe = (
    e: { id: string; date: Date; startTime: Date; endTime: Date | null; duration: number | null; jobNumber: string | null; tripPhotoCount: number; emailedAt: Date | null },
    fallbackTitle: string,
    extra: string | null,
  ): Candidate => ({
    id: e.id,
    date: dateKey(e.date),
    title: e.jobNumber ? `#${e.jobNumber}` : fallbackTitle,
    detail: [
      formatKeyShort(dateKey(e.date)),
      `${formatTime12(e.startTime)} → ${e.endTime ? formatTime12(e.endTime) : '…'}`,
      e.duration == null ? null : formatHM(e.duration),
      extra,
    ].filter(Boolean).join(' · '),
    photos: e.tripPhotoCount,
    emailedAt: e.emailedAt,
  })

  if (kind === 'hourly') {
    const entries = await prisma.timeEntry.findMany({
      where: { userId, companyId, endTime: { not: null }, date: { gte: since } },
      orderBy: { startTime: 'desc' },
      take: MAX_CANDIDATES,
    })
    return entries.map(e => describe(e, e.observation?.trim().slice(0, 40) || 'Turno', e.calculatedAmount == null ? null : money(e.calculatedAmount)))
  }
  const jobs = await prisma.paymentEntry.findMany({
    where: { userId, companyId, completed: true, date: { gte: since } },
    orderBy: { startTime: 'desc' },
    take: MAX_CANDIDATES,
  })
  return jobs.map(j => describe(j, j.client?.trim().slice(0, 40) || 'Trabajo', money(jobTotal({ amount: j.amount ?? 0, tip: j.tip ?? 0, tolls: j.tolls, parking: j.parking, misc: j.misc }))))
}

// GET - Lo necesario para enviar un trabajo por correo (?kind=hourly|payment&jobId):
// a quién (los correos guardados de su compañía), qué otros trabajos se pueden
// agregar y el número de ticket que sigue si se pide revisar un pago
export async function GET(request: NextRequest) {
  try {
    const authResult = await validateSession()
    if (!authResult.success) return authResult.response
    const { user } = authResult

    const { searchParams } = new URL(request.url)
    const kind = searchParams.get('kind')
    const jobId = searchParams.get('jobId')
    if (!isJobEmailKind(kind) || !jobId) return NextResponse.json({ success: false, error: 'Falta el trabajo' }, { status: 400 })

    const company = await jobCompany(user.id, kind, jobId)
    if (!company) return NextResponse.json({ success: false, error: 'Trabajo no encontrado' }, { status: 404 })

    const candidates = await candidatesFor(user.id, kind, company.companyId, company.date)
    // El trabajo abierto siempre está (aunque sea viejo o siga en curso)
    if (!candidates.some(c => c.id === jobId)) {
      const [own] = await loadEmailJobs(user.id, kind, [jobId])
      if (own) {
        candidates.unshift({
          id: own.id,
          date: own.date,
          title: own.jobNumber ? `#${own.jobNumber}` : 'Este trabajo',
          detail: `${formatKeyShort(own.date)} · ${formatTime12(own.startTime)} → ${own.endTime ? formatTime12(own.endTime) : '…'}`,
          photos: own.photos.length,
          emailedAt: null,
        })
      }
    }

    const ticket = kind === 'hourly' && company.companyId ? await ticketCount(company.companyId) : null

    return NextResponse.json({
      success: true,
      data: {
        ticket,
        configured: isEmailConfigured(),
        recipients: splitEmails(company.emails),
        senderEmail: user.email,
        candidates,
      },
    })
  } catch (error) {
    console.error('Error preparing job email:', error)
    return NextResponse.json({ success: false, error: 'Error al preparar el correo' }, { status: 500 })
  }
}

// POST - Envía por correo uno o varios trabajos con toda su información y las
// capturas del GPS. Body: kind, jobIds, to (correos), message (opcional),
// copyMe (copia al usuario). Los correos quedan guardados en la compañía.
// Para pedir que revisen un pago, en vez de jobIds y message: companyId, review
// [{ jobId, kinds }], ticket (su número) y texts (lo que se modificó del correo);
// va en inglés con la foto de la hoja y las capturas del GPS, y cada trabajo
// queda con la corrección pendiente; con `recipientPhoto` (data URL JPEG o
// PNG), la foto de quien lo recibe va junto al saludo. Con `preview` no se
// envía nada: devuelve el correo tal como va a llegar (el de revisión, con lo
// recién escrito (`written`) en inglés; el de los datos del trabajo, con su
// asunto).
export async function POST(request: NextRequest) {
  try {
    const authResult = await validateSession()
    if (!authResult.success) return authResult.response
    const { user } = authResult

    const body = await request.json().catch(() => null)
    if (!body || typeof body !== 'object') return NextResponse.json({ success: false, error: 'Solicitud inválida' }, { status: 400 })

    const { kind } = body
    if (!isJobEmailKind(kind)) return NextResponse.json({ success: false, error: 'Solicitud inválida' }, { status: 400 })
    const review = body.review === undefined ? null : parseReview(body.review)
    if (body.review !== undefined && (!review || kind !== 'hourly')) return NextResponse.json({ success: false, error: 'Elige qué pedir que revisen' }, { status: 400 })
    const rawIds: unknown = review ? review.map(request => request.jobId) : body.jobIds
    if (!Array.isArray(rawIds) || rawIds.some(id => typeof id !== 'string' || id.length > 64)) {
      return NextResponse.json({ success: false, error: 'Elige los trabajos a enviar' }, { status: 400 })
    }
    const jobIds = [...new Set(rawIds as string[])]
    if (jobIds.length === 0) return NextResponse.json({ success: false, error: 'Elige al menos un trabajo' }, { status: 400 })
    if (jobIds.length > MAX_JOBS_PER_EMAIL) {
      return NextResponse.json({ success: false, error: `Se pueden enviar hasta ${MAX_JOBS_PER_EMAIL} trabajos por correo` }, { status: 400 })
    }

    // Los dos correos se ven antes de enviarlos: el de revisión y el de los datos del trabajo
    const preview = body.preview === true
    if (review && body.ticket === undefined) {
      return NextResponse.json({ success: false, error: 'Actualiza la app para pedir la revisión: ahora ves el correo antes de enviarlo.' }, { status: 400 })
    }
    const ticket = review ? intInRange(body.ticket, 1, MAX_TICKET) : null
    if (review && ticket === null) return NextResponse.json({ success: false, error: 'Revisa el número de ticket' }, { status: 400 })
    const written = parseTexts(body.texts)
    if (!written.ok) return NextResponse.json({ success: false, error: written.error }, { status: 400 })
    // La foto de quien recibe el correo de revisión, junto al saludo (opcional)
    const recipientPhoto = review ? parseRecipientPhoto(body.recipientPhoto) : undefined
    if (recipientPhoto === null) return NextResponse.json({ success: false, error: RECIPIENT_PHOTO_ERROR }, { status: 400 })
    const recipients = parseEmailList(body.to)
    if (!recipients.ok) return NextResponse.json({ success: false, error: recipients.error }, { status: 400 })
    if (recipients.value.length === 0) return NextResponse.json({ success: false, error: 'Escribe el correo de destino' }, { status: 400 })

    if (body.message !== undefined && body.message !== null && typeof body.message !== 'string') {
      return NextResponse.json({ success: false, error: 'Mensaje inválido' }, { status: 400 })
    }
    const message = typeof body.message === 'string' ? body.message.trim() : ''
    if (message.length > MAX_EMAIL_MESSAGE) {
      return NextResponse.json({ success: false, error: `El mensaje puede tener hasta ${MAX_EMAIL_MESSAGE} caracteres` }, { status: 400 })
    }

    if (!isEmailConfigured()) {
      return NextResponse.json(
        { success: false, code: 'EMAIL_NOT_CONFIGURED', error: 'El envío directo de correos no está disponible' },
        { status: 503 }
      )
    }

    const jobs = review ? [] : await loadEmailJobs(user.id, kind, jobIds)
    if (!review && jobs.length !== jobIds.length) return NextResponse.json({ success: false, error: 'Trabajo no encontrado' }, { status: 404 })
    // Cada correo es de una sola compañía: no se mezclan trabajos de dos
    if (new Set(jobs.map(j => j.company?.id ?? null)).size > 1) {
      return NextResponse.json({ success: false, error: 'Envía en cada correo los trabajos de una sola compañía' }, { status: 400 })
    }
    // Lo que falta se calcula aquí con los trabajos guardados, no con lo que mande la app
    const reviewCompany = review && typeof body.companyId === 'string' ? await getUserCompany(user.id, body.companyId) : null
    const others = review && reviewCompany ? await englishOthers(user.id, review) : null
    const asked = others && reviewCompany ? await loadReviewJobs(user.id, reviewCompany, others.review) : null
    if (review && !asked) return NextResponse.json({ success: false, error: 'Alguno de estos trabajos cambió. Cierra y ábrelo otra vez.' }, { status: 409 })
    if ((asked ? reviewBytes(asked.jobs) + (recipientPhoto?.data.length ?? 0) : attachmentBytes(jobs)) > MAX_ATTACHMENT_BYTES) {
      return NextResponse.json(
        { success: false, error: 'Las imágenes pesan mucho para un solo correo. Envía menos trabajos a la vez.' },
        { status: 413 }
      )
    }

    const identity = reportIdentity(user)
    const sender: ReviewSender = { ...identity, email: user.email }
    const ticketTaken = async (companyId: string, number: number) => {
      const { next } = await ticketCount(companyId)
      return NextResponse.json({ success: false, error: `El ticket #${number} ya lo usaste en otro correo. El que sigue es el #${next}.` }, { status: 409 })
    }
    const use = reviewCompany && ticket !== null ? await ticketUse(reviewCompany.id, ticket, jobIds) : 'new'
    if (use === 'used' && reviewCompany && ticket !== null) return await ticketTaken(reviewCompany.id, ticket)
    const holiday = holidayOn(new Date())
    const parts = asked && reviewCompany && ticket !== null
      ? { jobs: asked.jobs, company: reviewCompany, sender, ticket, holiday, recipientPhoto: recipientPhoto ?? null, defaults: reviewTexts({ jobs: asked.jobs, sender, ticket, holiday, followUp: use === 'followUp' }) }
      : null

    if (preview && parts) {
      const english = await englishTexts(user.id, written.value, body.written)
      const texts = { ...parts.defaults, ...english.texts }
      const { html } = buildReviewEmail({
        ...parts, texts,
        // En la vista previa la foto de quien lo recibe va tal cual (en el correo, adjunta)
        imageSrc: (photoKind, photo) => (photoKind === 'recipient'
          ? `data:${photo.mimeType};base64,${photo.data.toString('base64')}`
          : `/api/${photoKind === 'sheet' ? 'payroll-report/photos' : 'trip-photos'}/${photo.id}`),
      })
      // Lo de "otra cosa" ya en inglés: al enviar vuelve igual y el correo sale como se vio
      const othersEnglish = Object.fromEntries((others?.review ?? []).flatMap(request => (request.other?.english ? [[request.jobId, request.other.english]] : [])))
      return NextResponse.json({ success: true, data: { html, texts, defaults: parts.defaults, translated: english.translated && (others?.translated ?? true), others: othersEnglish } })
    }
    if (preview && !review) {
      const { subject, html } = buildJobsEmail(jobs, sender, message || null, { holiday, imageSrc: photo => `/api/trip-photos/${photo.id}` })
      return NextResponse.json({ success: true, data: { subject, html } })
    }

    const limitKey = `job-email:${user.id}`
    if (await countHits(limitKey, DAY_MS) >= MAX_SENDS_PER_DAY) {
      return NextResponse.json({ success: false, error: 'Llegaste al límite de correos de hoy. Intenta mañana.' }, { status: 429 })
    }
    await recordHit(limitKey)

    const reviewEmail = parts && buildReviewEmail({ ...parts, texts: { ...parts.defaults, ...written.value } })
    const email = reviewEmail ?? buildJobsEmail(jobs, sender, message || null, { holiday })
    const copy = body.copyMe !== false && !recipients.value.includes(user.email.toLowerCase())
    const emailedTo = recipients.value.join(', ')
    const details = reviewEmail && { subject: reviewEmail.subject, recipients: emailedTo, missing: reviewEmail.missing }
    if (parts && details && use === 'new' && !(await reserveTicket(user.id, parts.company.id, parts.ticket, details))) {
      return NextResponse.json({ success: false, error: `El ticket #${parts.ticket} ya se está enviando. Espera un momento y revisa si salió.` }, { status: 409 })
    }
    try {
      await sendMail({
        fromName: `${identity.label} ${asked ? 'via' : 'vía'} Meditron`,
        to: recipients.value,
        cc: copy ? [user.email] : undefined,
        replyTo: user.email,
        subject: email.subject,
        html: email.html,
        text: email.text,
        attachments: email.attachments,
      })
    } catch (error) {
      console.error('Error sending job email:', error)
      if (parts) await releaseTicket(parts.company.id, parts.ticket)
      return NextResponse.json({ success: false, error: 'No se pudo enviar el correo. Intenta de nuevo en unos minutos.' }, { status: 502 })
    }

    // Queda anotado en cada trabajo, y la próxima vez los correos ya están puestos
    const sentAt = new Date()
    if (asked && parts && details) {
      await ticketSent(parts.company.id, parts.ticket, details, jobIds, sentAt)
      await noteReviewAsked(user.id, asked.requested, parts.ticket)
    }
    const companyIds = reviewCompany ? [reviewCompany.id] : [...new Set(jobs.map(j => j.company?.id ?? null))]
    const companyId = companyIds.length === 1 ? companyIds[0] : null
    if (kind === 'hourly') {
      await prisma.timeEntry.updateMany({ where: { userId: user.id, id: { in: jobIds } }, data: { emailedAt: sentAt, emailedTo } })
      if (companyId) await prisma.company.updateMany({ where: { id: companyId, userId: user.id }, data: { jobEmails: emailedTo } })
    } else {
      await prisma.paymentEntry.updateMany({ where: { userId: user.id, id: { in: jobIds } }, data: { emailedAt: sentAt, emailedTo } })
      if (companyId) await prisma.payCompany.updateMany({ where: { id: companyId, userId: user.id }, data: { jobEmails: emailedTo } })
    }

    return NextResponse.json({ success: true, data: { sentAt, recipients: recipients.value, copiedTo: copy ? user.email : null } })
  } catch (error) {
    console.error('Error sending jobs by email:', error)
    return NextResponse.json({ success: false, error: 'Error al enviar el correo' }, { status: 500 })
  }
}
