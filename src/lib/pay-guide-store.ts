// Pone en los trabajos ya registrados lo acordado con la compañía: la hora y la
// propina del vehículo, el driving time de su nota y las horas garantizadas. En los que ya se
// cobraron o se cotejaron con el reporte solo pone la garantía de horas, para que
// el trabajo diga lo mismo que la hoja. Nunca toca lo puesto a mano. Solo servidor.

import type { Prisma } from '@prisma/client'
import { prisma } from './prisma'
import { overtimeRulesOf, rateFor, ruleFor, type Company } from './companies'
import { dateKeyToUTC, toDateKey } from './date-keys'
import { entryTotal, extrasPay, followsRate, round2, SAME_MONEY } from './job-pay'
import { addExtras, cashTipTwin, extrasOf, followGuarantee, followGuide, guideExtras, guideOf, missingExtras, missingGuarantee, type PayExtraParts } from './pay-guide'
import { refreshTotals, touch, type Touched } from './pay-periods'
import type { UnfilledPay } from './reviewed-pay'

const jobSelect = {
  id: true, date: true, weekId: true, duration: true, jobNumber: true, calculatedAmount: true, driveHours: true, drivePay: true, gratuity: true, guaranteePay: true,
  tip: true, vehicle: true, observation: true, reconciledAt: true, companyPaid: true,
} satisfies Prisma.TimeEntrySelect

type JobRow = Prisma.TimeEntryGetPayload<{ select: typeof jobSelect }>

function findEnded(userId: string, companyId: string, fromKey?: string): Promise<JobRow[]> {
  return prisma.timeEntry.findMany({
    where: { userId, companyId, endTime: { not: null }, ...(fromKey ? { date: { gte: dateKeyToUTC(fromKey) } } : {}) },
    select: jobSelect,
    orderBy: { startTime: 'desc' },
  })
}

/** Sin pago anotado y sin cotejar con el reporte */
const isOpen = (row: JobRow) => row.reconciledAt === null && (row.companyPaid ?? 0) <= 0

interface ExtrasChange {
  row: JobRow
  extras: PayExtraParts
  /** Su propina en cash era la que paga la compañía: deja de contar como cash */
  tipMoved?: boolean
}

async function saveExtras(userId: string, company: Company, changes: readonly ExtrasChange[]): Promise<void> {
  if (changes.length === 0) return
  const touched: Touched = { weekIds: new Set(), days: new Map() }
  await prisma.$transaction(changes.map(({ row, extras, tipMoved }) => {
    const date = toDateKey(row.date)
    touch(touched, row.weekId, company.id, date)
    const calculatedAmount = entryTotal(row, rateFor(company, date, row.vehicle)) + extrasPay(extras) - extrasPay(row)
    // Si mientras tanto se cotejó, ya quedó con lo del reporte
    const guard = isOpen(row) ? { reconciledAt: null } : {}
    return prisma.timeEntry.updateMany({ where: { id: row.id, userId, ...guard }, data: { ...extras, calculatedAmount, ...(tipMoved ? { tip: 0 } : {}) } })
  }))
  await refreshTotals(userId, [company], touched)
}

const jobOf = (row: JobRow) => ({ vehicle: row.vehicle, note: row.observation, seconds: row.duration })

interface Unfilled {
  row: JobRow
  missing: PayExtraParts
  /** Tiene en cash el mismo monto de la propina que falta: puede ser la misma */
  cashTip: number | null
}

/** Los trabajos a los que les falta algo de lo acordado: por cobrar (todo) y ya cobrados o cotejados (solo la garantía) */
async function findUnfilled(userId: string, company: Company): Promise<{ open: Unfilled[]; settled: Unfilled[] }> {
  const open: Unfilled[] = []
  const settled: Unfilled[] = []
  if (!company.trackPayDetail) return { open, settled }
  for (const row of await findEnded(userId, company.id)) {
    const date = toDateKey(row.date)
    const guide = guideOf(company, date, row.vehicle)
    const overtime = overtimeRulesOf(ruleFor(company, date)) !== null
    if (isOpen(row)) {
      const missing = missingExtras(row, guide, jobOf(row), overtime)
      if (missing) open.push({ row, missing, cashTip: cashTipTwin(row.tip, missing) })
      continue
    }
    const guaranteePay = missingGuarantee(row, guide, overtime) ?? 0
    if (guaranteePay > 0) settled.push({ row, missing: { driveHours: 0, drivePay: 0, gratuity: 0, guaranteePay }, cashTip: null })
  }
  return { open, settled }
}

const missingTotal = (list: readonly Unfilled[]) => round2(list.reduce((sum, { missing }) => sum + extrasPay(missing), 0))

export async function unfilledSummary(userId: string, company: Company): Promise<UnfilledPay> {
  const { open, settled } = await findUnfilled(userId, company)
  return {
    count: open.length,
    amount: missingTotal(open),
    settled: settled.length,
    cashTips: open.flatMap(({ row, cashTip }) => (cashTip === null ? [] : [{ id: row.id, jobNumber: row.jobNumber, date: toDateKey(row.date), amount: cashTip }])),
  }
}

/**
 * Suma lo que falta. `sameTip`: si la propina en cash del mismo monto es la que
 * paga la compañía; sin contestar, en esos trabajos la propina no se suma.
 */
export async function fillUnfilled(userId: string, company: Company, sameTip: boolean | null): Promise<{ count: number; amount: number; settled: number }> {
  const { open, settled } = await findUnfilled(userId, company)
  const ready = open
    .map(item => (item.cashTip !== null && sameTip === null ? { ...item, missing: { ...item.missing, gratuity: 0 } } : item))
    .filter(({ missing }) => extrasPay(missing) > 0)
  await saveExtras(userId, company, [...ready, ...settled].map(({ row, missing, cashTip }) => ({
    row, extras: addExtras(row, missing), tipMoved: cashTip !== null && sameTip === true,
  })))
  return { count: ready.length, amount: missingTotal(ready), settled: settled.length }
}

const sameExtras = (a: PayExtraParts, b: PayExtraParts) =>
  a.driveHours === b.driveHours && Math.abs(a.drivePay - b.drivePay) < SAME_MONEY && Math.abs(a.gratuity - b.gratuity) < SAME_MONEY && a.guaranteePay === b.guaranteePay

/** Cambió lo acordado desde `fromKey`: los trabajos que lo seguían se ponen al día */
export async function followNewGuide(userId: string, before: Company, after: Company, fromKey: string): Promise<void> {
  const changes = (await findEnded(userId, after.id, fromKey)).flatMap((row): ExtrasChange[] => {
    const date = toDateKey(row.date)
    if (overtimeRulesOf(ruleFor(after, date)) === null && !followsRate(row, rateFor(after, date, row.vehicle))) return []
    const current = extrasOf(row)
    const old = guideExtras(guideOf(before, date, row.vehicle), jobOf(row))
    const next = guideExtras(guideOf(after, date, row.vehicle), jobOf(row))
    // En lo ya cobrado o cotejado solo se mueve la garantía que ya tenía: sus horas valen lo que diga la tarifa
    const settled = current.guaranteePay === null ? current : { ...current, guaranteePay: followGuarantee(current.guaranteePay, old, next) }
    const extras = isOpen(row) ? followGuide(current, old, next) : settled
    return sameExtras(extras, current) ? [] : [{ row, extras }]
  })
  await saveExtras(userId, after, changes)
}
