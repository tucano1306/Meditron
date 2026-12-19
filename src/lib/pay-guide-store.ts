// Suma a los trabajos por cobrar lo acordado con la compañía: la propina del
// vehículo y el driving time de su nota. Nunca toca los que ya se cobraron o se
// cotejaron con el reporte ni lo que está puesto a mano. Solo servidor.

import type { Prisma } from '@prisma/client'
import { prisma } from './prisma'
import { overtimeRulesOf, ruleFor, type Company } from './companies'
import { dateKeyToUTC, toDateKey } from './date-keys'
import { entryTotal, extrasPay, followsRate, round2 } from './job-pay'
import { addExtras, followGuide, guideExtras, guideOf, missingExtras, type PayExtraParts } from './pay-guide'
import { refreshTotals, touch, type Touched } from './pay-periods'

const openSelect = {
  id: true, date: true, weekId: true, duration: true, calculatedAmount: true, driveHours: true, drivePay: true, gratuity: true, vehicle: true, observation: true,
} satisfies Prisma.TimeEntrySelect

type OpenRow = Prisma.TimeEntryGetPayload<{ select: typeof openSelect }>

/** Terminados, sin pago anotado y sin cotejar */
function findOpen(userId: string, companyId: string, fromKey?: string): Promise<OpenRow[]> {
  return prisma.timeEntry.findMany({
    where: {
      userId, companyId, endTime: { not: null }, reconciledAt: null, OR: [{ companyPaid: null }, { companyPaid: { lte: 0 } }],
      ...(fromKey ? { date: { gte: dateKeyToUTC(fromKey) } } : {}),
    },
    select: openSelect,
  })
}

interface ExtrasChange { row: OpenRow; extras: PayExtraParts }

async function saveExtras(userId: string, company: Company, changes: readonly ExtrasChange[]): Promise<void> {
  if (changes.length === 0) return
  const touched: Touched = { weekIds: new Set(), days: new Map() }
  await prisma.$transaction(changes.map(({ row, extras }) => {
    const date = toDateKey(row.date)
    touch(touched, row.weekId, company.id, date)
    const calculatedAmount = entryTotal(row, ruleFor(company, date).hourlyRate) + extrasPay(extras) - extrasPay(row)
    return prisma.timeEntry.updateMany({ where: { id: row.id, userId, reconciledAt: null }, data: { ...extras, calculatedAmount } })
  }))
  await refreshTotals(userId, [company], touched)
}

const jobOf = (row: OpenRow) => ({ vehicle: row.vehicle, note: row.observation })

/** Los trabajos por cobrar a los que les falta sumar algo de lo acordado */
async function findUnfilled(userId: string, company: Company): Promise<{ row: OpenRow; missing: PayExtraParts }[]> {
  if (!company.trackPayDetail) return []
  return (await findOpen(userId, company.id)).flatMap(row => {
    const date = toDateKey(row.date)
    const missing = missingExtras(row, guideOf(company, date), jobOf(row), overtimeRulesOf(ruleFor(company, date)) !== null)
    return missing ? [{ row, missing }] : []
  })
}

export async function unfilledSummary(userId: string, company: Company): Promise<{ count: number; amount: number }> {
  const list = await findUnfilled(userId, company)
  return { count: list.length, amount: round2(list.reduce((sum, { missing }) => sum + extrasPay(missing), 0)) }
}

/** Suma lo que falta a los trabajos por cobrar */
export async function fillUnfilled(userId: string, company: Company): Promise<{ count: number; amount: number }> {
  const list = await findUnfilled(userId, company)
  await saveExtras(userId, company, list.map(({ row, missing }) => ({ row, extras: addExtras(row, missing) })))
  return { count: list.length, amount: round2(list.reduce((sum, { missing }) => sum + extrasPay(missing), 0)) }
}

/** Cambió lo acordado desde `fromKey`: los trabajos por cobrar que lo seguían se ponen al día */
export async function followNewGuide(userId: string, before: Company, after: Company, fromKey: string): Promise<void> {
  const rows = await findOpen(userId, after.id, fromKey)
  const changes = rows.flatMap(row => {
    const date = toDateKey(row.date)
    const rule = ruleFor(after, date)
    if (overtimeRulesOf(rule) === null && !followsRate(row, rule.hourlyRate)) return []
    const extras = followGuide(row, guideExtras(guideOf(before, date), jobOf(row)), guideExtras(guideOf(after, date), jobOf(row)))
    const same = extras.driveHours === row.driveHours && extras.drivePay === row.drivePay && extras.gratuity === row.gratuity
    return same ? [] : [{ row, extras }]
  })
  await saveExtras(userId, after, changes)
}
