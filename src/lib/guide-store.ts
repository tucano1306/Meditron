// Progreso de la guía para empezar, sacado de los datos de la persona: cada
// nivel está hecho cuando ya existe lo que enseña (su compañía, su vehículo,
// un ticket, un trabajo cerrado, un pago anotado). Solo se pregunta si existe.

import { prisma } from './prisma'
import { COUNTED_JOBS } from './payment-store'
import { loadCompanies } from './company-store'
import { usesJobsView, type Company } from './companies'
import { getFloridaDateString } from './utils'
import { STARTER_COMPANY_NAME } from './work-profiles'
import type { GuideProgress } from './guide'

/** Cambios hechos al crearse sola la compañía inicial no cuentan como revisarla */
const EDITED_AFTER_MS = 10_000

interface CompanyRow {
  name: string
  createdAt: Date
  updatedAt: Date
  payRules: { createdAt: Date; updatedAt: Date }[]
}

/** Configuró su compañía: le cambió el nombre, la tarifa o algo más, o creó otra */
function companyConfigured(companies: CompanyRow[], payCompanies: boolean): boolean {
  if (payCompanies || companies.length > 1) return true
  return companies.some(c => {
    const created = c.createdAt.getTime()
    return c.name !== STARTER_COMPANY_NAME
      || c.updatedAt.getTime() - created > EDITED_AFTER_MS
      || c.payRules.length > 1
      || c.payRules.some(r => r.updatedAt.getTime() - created > EDITED_AFTER_MS)
  })
}

const found = (row: { id: string } | null) => row !== null

/**
 * Se anota lo que paga la compañía por hora: por periodo (vista de semanas de
 * pago) o en cada trabajo (vista de trabajos con «Lo que pagó la empresa»)
 */
function hourlyTracksPay(company: Company, today: string): boolean {
  return !company.archived && (company.trackCompanyPaid || !usesJobsView(company, today))
}

export async function getGuideProgress(userId: string): Promise<GuideProgress> {
  const [companies, hourly, payCompany, vehicle, tickets, payJob, shift, paidJob, weekPayment, paidShift, payTimer, shiftTimer, openPayJob] = await Promise.all([
    prisma.company.findMany({
      where: { userId, archived: false },
      select: { name: true, createdAt: true, updatedAt: true, payRules: { select: { createdAt: true, updatedAt: true } } },
    }),
    loadCompanies(userId),
    prisma.payCompany.findFirst({ where: { userId, archived: false }, select: { id: true } }).then(found),
    prisma.vehicle.findFirst({ where: { userId, archived: false }, select: { id: true } }).then(found),
    prisma.fuelExpense.findMany({ where: { userId }, select: { id: true }, take: 2 }),
    prisma.paymentEntry.findFirst({ where: { userId, ...COUNTED_JOBS }, select: { id: true } }).then(found),
    prisma.timeEntry.findFirst({ where: { userId, duration: { not: null } }, select: { id: true } }).then(found),
    prisma.paymentEntry.findFirst({ where: { userId, ...COUNTED_JOBS, paymentStatus: 'paid' }, select: { id: true } }).then(found),
    prisma.weekPayment.findFirst({ where: { company: { userId } }, select: { id: true } }).then(found),
    prisma.timeEntry.findFirst({ where: { userId, companyPaid: { gt: 0 } }, select: { id: true } }).then(found),
    // Lo que todavía no cuenta: el cronómetro corriendo o un trabajo sin cerrar
    prisma.paymentEntry.findFirst({ where: { userId, completed: false }, select: { id: true } }).then(found),
    prisma.timeEntry.findFirst({ where: { userId, endTime: null }, select: { id: true } }).then(found),
    prisma.paymentEntry.findFirst({ where: { userId, completed: true, closedAt: null }, select: { id: true } }).then(found),
  ])

  let openJob: GuideProgress['openJob'] = null
  if (payTimer || shiftTimer) openJob = 'running'
  else if (openPayJob) openJob = 'open'

  const today = getFloridaDateString()
  return {
    payCompanies: payCompany,
    openJob,
    tracksPay: payCompany || hourly.some(company => hourlyTracksPay(company, today)),
    done: {
      company: companyConfigured(companies, payCompany),
      vehicle,
      fuel: tickets.length > 0,
      job: payJob || shift,
      fuelCycle: tickets.length > 1,
      paid: paidJob || weekPayment || paidShift,
    },
  }
}
