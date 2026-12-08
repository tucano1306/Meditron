// Servidor de la lista de trabajos por páginas (ver job-page). Con orden por
// fecha la página sale directo de la base de datos con el cursor; con orden por
// monto o $/h, o con filtro de monto, se ordenan solo las cifras de los trabajos
// y se trae entero nada más lo de la página. Los totales salen siempre de todo lo
// encontrado, con las mismas reglas que la lista entera.

import type { Prisma } from '@prisma/client'
import { prisma } from './prisma'
import { summarizeJobs, type JobTotals, type PaymentJob } from './payment-jobs'
import { isDateOrdered, jobSearchOrder, jobSearchWhere, refineJobs, type JobSearch } from './payment-search'
import { jobInclude, jobSumOf, jobSumSelect, serializeJob, type JobSum } from './payment-store'
import type { JobPage, PageRequest } from './job-page'

/** Trabajos que se revisan para ordenar por monto o $/h (solo sus cifras) */
const MAX_SUM_SCAN = 20_000

async function sumsOf(where: Prisma.PaymentEntryWhereInput, orderBy?: Prisma.PaymentEntryOrderByWithRelationInput[], take?: number): Promise<JobSum[]> {
  const rows = await prisma.paymentEntry.findMany({ where, select: jobSumSelect, orderBy, take })
  return rows.map(jobSumOf)
}

/** Totales del día entero de los días que salen en la página */
function dayTotals(sums: readonly JobSum[], jobs: readonly PaymentJob[]): Record<string, JobTotals> {
  const dates = new Set(jobs.map(job => job.date))
  const byDay = new Map<string, JobSum[]>()
  for (const sum of sums) {
    if (dates.has(sum.date)) byDay.set(sum.date, [...(byDay.get(sum.date) ?? []), sum])
  }
  return Object.fromEntries([...dates].map(date => [date, summarizeJobs(byDay.get(date) ?? [])]))
}

/** Orden por fecha: la página directo de la base de datos, a partir del último trabajo visto */
async function datePage(where: Prisma.PaymentEntryWhereInput, search: JobSearch, { limit, cursor }: PageRequest): Promise<JobPage> {
  const [rows, all] = await Promise.all([
    prisma.paymentEntry.findMany({
      where,
      include: jobInclude,
      orderBy: jobSearchOrder(search),
      take: limit + 1,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    }),
    cursor ? null : sumsOf(where),
  ])
  const jobs = rows.slice(0, limit).map(serializeJob)
  // Los días de la página, enteros aunque sigan en la página siguiente
  const dates = [...new Set(jobs.map(job => job.date))]
  const sums = all ?? (dates.length > 0 ? await sumsOf({ AND: [where, { date: { in: dates.map(d => new Date(`${d}T00:00:00Z`)) } }] }) : [])
  return {
    jobs,
    totals: all ? summarizeJobs(all) : null,
    found: all ? all.length : null,
    days: dayTotals(sums, jobs),
    nextCursor: rows.length > limit ? jobs[jobs.length - 1].id : null,
    truncated: false,
  }
}

/** Orden por monto, $/h o duración, o filtro de monto: se ordenan las cifras y se trae entera solo la página */
async function computedPage(userId: string, where: Prisma.PaymentEntryWhereInput, search: JobSearch, { limit, cursor }: PageRequest): Promise<JobPage> {
  const scanned = await sumsOf(where, jobSearchOrder(search), MAX_SUM_SCAN)
  const sums = refineJobs(scanned, search)
  const start = cursor ? sums.findIndex(sum => sum.id === cursor) + 1 : 0
  // El cursor ya no está (se borró el trabajo): la lista se vuelve a pedir desde arriba
  const slice = cursor && start === 0 ? [] : sums.slice(start, start + limit)
  const rows = slice.length > 0
    ? await prisma.paymentEntry.findMany({ where: { userId, id: { in: slice.map(sum => sum.id) } }, include: jobInclude })
    : []
  const byId = new Map(rows.map(row => [row.id, serializeJob(row)]))
  const jobs = slice.flatMap(sum => byId.get(sum.id) ?? [])
  return {
    jobs,
    totals: cursor ? null : summarizeJobs(sums),
    found: cursor ? null : sums.length,
    days: dayTotals(sums, jobs),
    nextCursor: slice.length > 0 && start + limit < sums.length ? slice[slice.length - 1].id : null,
    truncated: scanned.length === MAX_SUM_SCAN,
  }
}

/** Una página de los trabajos terminados que coinciden con la búsqueda */
export function jobPage(userId: string, search: JobSearch, page: PageRequest): Promise<JobPage> {
  const where = jobSearchWhere(userId, search)
  return isDateOrdered(search) ? datePage(where, search, page) : computedPage(userId, where, search, page)
}
