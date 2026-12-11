// Servidor del reporte de la semana de Por Pago (ver week-report): los
// trabajos cerrados de la semana, el parking fijo de las compañías, los
// misceláneos del negocio anotados aparte y los gastos personales de esa
// semana y de la anterior.

import { prisma } from './prisma'
import { addDaysToKey, dateKeyToUTC } from './date-keys'
import { getFloridaDateString } from './utils'
import { fuelRange } from './fuel'
import { COUNTED_JOBS, jobInclude, serializeJob } from './payment-store'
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

/** El reporte de la semana (lunes a domingo) que contiene ese día */
export async function weekReport(userId: string, day: string): Promise<WeekReport> {
  const { start, end } = fuelRange('week', day)
  const previous = { start: addDaysToKey(start, -7), end: addDaysToKey(start, -1) }
  const [rows, allowances, miscOutside, personal, previousPersonal] = await Promise.all([
    prisma.paymentEntry.findMany({
      where: { userId, ...COUNTED_JOBS, date: { gte: dateKeyToUTC(start), lte: dateKeyToUTC(end) } },
      include: jobInclude,
    }),
    parkingAllowances(userId),
    miscTotalBetween(userId, start, end),
    personalTotalsBetween(userId, start, end),
    personalTotalsBetween(userId, previous.start, previous.end),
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
