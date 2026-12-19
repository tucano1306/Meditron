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
import type { ReviewRequest } from '@/lib/reviewed-pay'
import { noteReviewAsked, requestedFaults } from '@/lib/reviewed-store'
import {
  attachmentBytes, buildJobsEmail, isJobEmailKind, loadEmailJobs, reviewJob,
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

/** `review: [{ jobId, kinds }]`: qué se pide revisar en cada trabajo. null: no es válido */
function parseReview(value: unknown): ReviewRequest[] | null {
  if (!Array.isArray(value) || value.length === 0) return null
  const requests = new Map<string, ReviewRequest>()
  for (const raw of value) {
    const item = raw as Record<string, unknown> | null
    const kinds = Array.isArray(item?.kinds) ? [...new Set(item.kinds)].filter((kind): kind is FaultKind => FAULT_KINDS.some(known => known === kind)) : []
    if (typeof item?.jobId !== 'string' || item.jobId.length > 64 || kinds.length === 0) return null
    requests.set(item.jobId, { jobId: item.jobId, kinds })
  }
  return [...requests.values()]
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
// a quién (los correos guardados de su compañía) y qué otros trabajos se pueden agregar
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

    return NextResponse.json({
      success: true,
      data: {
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
// Para pedir que revisen un pago, en vez de jobIds: companyId y review
// [{ jobId, kinds }]; cada trabajo queda con la corrección pendiente.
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

    const loaded = await loadEmailJobs(user.id, kind, jobIds)
    if (loaded.length !== jobIds.length) return NextResponse.json({ success: false, error: 'Trabajo no encontrado' }, { status: 404 })
    // Lo que falta se calcula aquí con los trabajos guardados, no con lo que mande la app
    const reviewCompany = review && typeof body.companyId === 'string' ? await getUserCompany(user.id, body.companyId) : null
    const faults = review && reviewCompany ? await requestedFaults(user.id, reviewCompany, review) : null
    if (review && !faults) return NextResponse.json({ success: false, error: 'Alguno de estos trabajos cambió. Cierra y ábrelo otra vez.' }, { status: 409 })
    const jobs = faults ? loaded.map(job => reviewJob(job, faults.get(job.id) ?? [])) : loaded
    if (attachmentBytes(jobs) > MAX_ATTACHMENT_BYTES) {
      return NextResponse.json(
        { success: false, error: 'Las capturas pesan mucho para un solo correo. Envía menos trabajos a la vez.' },
        { status: 413 }
      )
    }

    const limitKey = `job-email:${user.id}`
    if (await countHits(limitKey, DAY_MS) >= MAX_SENDS_PER_DAY) {
      return NextResponse.json({ success: false, error: 'Llegaste al límite de correos de hoy. Intenta mañana.' }, { status: 429 })
    }
    await recordHit(limitKey)

    const identity = reportIdentity(user)
    const email = buildJobsEmail(jobs, { ...identity, email: user.email }, message || null)
    const copy = body.copyMe !== false && !recipients.value.includes(user.email.toLowerCase())
    try {
      await sendMail({
        fromName: `${identity.label} vía Meditron`,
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
      return NextResponse.json({ success: false, error: 'No se pudo enviar el correo. Intenta de nuevo en unos minutos.' }, { status: 502 })
    }

    // Queda anotado en cada trabajo, y la próxima vez los correos ya están puestos
    const sentAt = new Date()
    const emailedTo = recipients.value.join(', ')
    if (faults) await noteReviewAsked(user.id, faults)
    const companyIds = [...new Set(jobs.map(j => j.company?.id ?? null))]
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
