// El número de cada correo que pide revisar un pago ("Ticket #6"), seguido por
// compañía. El número se aparta antes de enviar: así dos envíos a la vez no
// salen con el mismo. La compañía que llega aquí ya es del usuario. Solo servidor.

import { Prisma } from '@prisma/client'
import { toDateKey } from './date-keys'
import { prisma } from './prisma'
import type { ReviewTicketInfo } from './reviewed-pay'

/** Un número apartado cuyo correo nunca salió se puede volver a usar después de este tiempo */
const STALE_MS = 5 * 60 * 1000
const MAX_LISTED = 50

export interface TicketCount {
  /** El que sigue */
  next: number
  /** El último que se envió; null si todavía no hay */
  last: number | null
}

/** El que sigue al último ticket creado, saltando los que ya se usaron */
export async function ticketCount(companyId: string): Promise<TicketCount> {
  const sent = await prisma.reviewTicket.findMany({ where: { companyId, sentAt: { not: null } }, select: { number: true }, orderBy: { createdAt: 'desc' } })
  const last = sent[0]?.number ?? null
  const used = new Set(sent.map(ticket => ticket.number))
  let next = (last ?? 0) + 1
  while (used.has(next)) next++
  return { next, last }
}

/**
 * Para qué sirve ese número con estos trabajos: es nuevo, es un recordatorio
 * del ticket que ya los pidió (followUp), o ya es de otros trabajos (used).
 */
export async function ticketUse(companyId: string, number: number, jobIds: readonly string[]): Promise<'new' | 'followUp' | 'used'> {
  const ticket = await prisma.reviewTicket.findUnique({
    where: { companyId_number: { companyId, number } },
    select: { sentAt: true, entries: { where: { id: { in: [...jobIds] } }, select: { id: true } } },
  })
  if (!ticket?.sentAt) return 'new'
  return ticket.entries.length === jobIds.length ? 'followUp' : 'used'
}

interface TicketDetails {
  subject: string
  recipients: string
  missing: number
}

/** Aparta el número para enviar. false: otro envío lo tomó primero */
export async function reserveTicket(userId: string, companyId: string, number: number, details: TicketDetails): Promise<boolean> {
  await prisma.reviewTicket.deleteMany({ where: { companyId, number, sentAt: null, createdAt: { lt: new Date(Date.now() - STALE_MS) } } })
  try {
    await prisma.reviewTicket.create({ data: { userId, companyId, number, ...details }, select: { id: true } })
    return true
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') return false
    throw error
  }
}

/** El correo no salió: el número queda libre */
export async function releaseTicket(companyId: string, number: number): Promise<void> {
  await prisma.reviewTicket.deleteMany({ where: { companyId, number, sentAt: null } })
}

/** El correo salió: queda con sus trabajos */
export async function ticketSent(companyId: string, number: number, details: TicketDetails, jobIds: readonly string[], sentAt: Date): Promise<void> {
  await prisma.reviewTicket.update({
    where: { companyId_number: { companyId, number } },
    data: { ...details, sentAt, entries: { connect: jobIds.map(id => ({ id })) } },
    select: { id: true },
  })
}

/** Los tickets enviados, del más nuevo al más viejo */
export async function ticketsOf(companyId: string): Promise<ReviewTicketInfo[]> {
  const tickets = await prisma.reviewTicket.findMany({
    where: { companyId, sentAt: { not: null } },
    select: {
      number: true, missing: true, sentAt: true,
      entries: { select: { id: true, jobNumber: true, date: true, correctionPending: true, correctionResolved: true }, orderBy: { startTime: 'asc' } },
    },
    orderBy: { createdAt: 'desc' },
    take: MAX_LISTED,
  })
  return tickets.map(({ number, missing, sentAt, entries }) => ({
    number,
    missing,
    sentAt: (sentAt ?? new Date(0)).toISOString(),
    jobs: entries.map(entry => ({ id: entry.id, jobNumber: entry.jobNumber, date: toDateKey(entry.date) })),
    pending: entries.some(entry => entry.correctionPending && !entry.correctionResolved),
  }))
}
