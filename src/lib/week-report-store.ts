// Servidor del reporte de la semana de Por Pago (ver week-report): los
// trabajos cerrados de la semana, el parking fijo de las compañías, los
// misceláneos del negocio anotados aparte y los gastos personales de esa
// semana y de la anterior. De una sola compañía trae nada más lo suyo: los
// misceláneos aparte y los gastos personales no son de ninguna.

import { prisma } from './prisma'
import { addDaysToKey, dateKeyToUTC } from './date-keys'
import { getFloridaDateString } from './utils'
import { fuelRange } from './fuel'
import { COUNTED_JOBS, jobInclude, serializeJob } from './payment-store'
import { companyWhere } from './payment-search'
import { EMPTY_PERSONAL } from './personal-expenses'
import { personalTotalsBetween } from './personal-expense-store'
import { miscTotalBetween } from './misc-expense-store'
import { earnedOf, tripLinesOf, type ParkingAllowance, type WeekReport } from './week-report'

/** Compañías del usuario que pagan un parking fijo por trabajo */
async function parkingAllowances(userId: string): Promise<Map<string, ParkingAllowance>> {
  const rows = await prisma.payCompany.findMany({
    where: { userId, parkingAllowance: { not: null } },
    select: { id: true, name: true, color: true, parkingAllowance: true },
  })
  return new Map(rows.flatMap(row => (row.parkingAllowance === null ? [] : [[row.id, { name: row.name, color: row.color, allowance: row.parkingAllowance }] as const])))
}

/**
 * El reporte de la semana (lunes a domingo) que contiene ese día. Con
 * `companyIds`, solo el de esas compañías (vacío = de todas, con lo personal)
 */
export async function weekReport(userId: string, day: string, companyIds: readonly string[] = []): Promise<WeekReport> {
  const { start, end } = fuelRange('week', day)
  const previous = { start: addDaysToKey(start, -7), end: addDaysToKey(start, -1) }
  const companies = companyWhere(companyIds)
  const [rows, allowances, miscOutside, personal, previousPersonal] = await Promise.all([
    prisma.paymentEntry.findMany({
      where: { userId, ...COUNTED_JOBS, ...companies, date: { gte: dateKeyToUTC(start), lte: dateKeyToUTC(end) } },
      include: jobInclude,
    }),
    parkingAllowances(userId),
    companies ? 0 : miscTotalBetween(userId, start, end),
    companies ? EMPTY_PERSONAL : personalTotalsBetween(userId, start, end),
    companies ? EMPTY_PERSONAL : personalTotalsBetween(userId, previous.start, previous.end),
  ])
  const jobs = rows.map(serializeJob)
  return {
    start,
    end,
    today: getFloridaDateString(),
    ...earnedOf(jobs),
    ...tripLinesOf(jobs, allowances, miscOutside),
    personal,
    previousPersonal,
  }
}
