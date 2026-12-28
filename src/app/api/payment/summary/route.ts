import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { companyWhere, parseCompanyIds } from '@/lib/payment-search'
import { validateSession } from '@/lib/auth-utils'
import { COUNTED_JOBS, jobInclude, serializeJob } from '@/lib/payment-store'
import { addDaysToKey, getPayPeriod } from '@/lib/companies'
import { jobEarned, jobOwed, NO_PAYMENT_METHOD, ratePerHour, summarizeJobs, type PaymentJob } from '@/lib/payment-jobs'
import { getFloridaDateString } from '@/lib/utils'
import { countsDays } from '@/lib/pay-companies'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** Las semanas del modo por pago van de lunes a domingo */
const WEEK_STARTS_ON = 1
const CHART_WEEKS = 8

function inRange(job: PaymentJob, from: string, to: string): boolean {
  return job.date >= from && job.date <= to
}

const cents = (value: number) => Math.round(value * 100) / 100

/**
 * Cómo te pagan en el mes: lo que te paga cada forma de pago (pagos y gastos
 * del viaje, lo que te deben y lo ya cobrado; la propina cash no, esa te la da
 * el cliente). Un trabajo sin forma de pago va con la de su compañía; si
 * tampoco tiene, en "sin anotar".
 */
function methodGroups(jobs: PaymentJob[], companyMethods: ReadonlyMap<string, string | null>) {
  const groups = new Map<string, { key: string; owed: number; pending: number; count: number }>()
  for (const job of jobs) {
    const key = job.paymentMethod || (job.companyId ? companyMethods.get(job.companyId) : null) || NO_PAYMENT_METHOD
    const group = groups.get(key) ?? { key, owed: 0, pending: 0, count: 0 }
    const owed = jobOwed(job)
    group.owed += owed
    if (job.paymentStatus === 'pending') group.pending += owed
    group.count += 1
    groups.set(key, group)
  }
  return [...groups.values()]
    .map(g => ({ ...g, owed: cents(g.owed), pending: cents(g.pending) }))
    .sort((a, b) => b.owed - a.owed)
}

/** Lo ganado con cada compañía (los días cuentan para las que pagan por día) */
function companyGroups(jobs: PaymentJob[]) {
  const groups = new Map<string, { id: string; name: string; color: string; perDay: boolean; earned: number; tips: number; count: number; seconds: number; pending: number; dates: Set<string> }>()
  for (const job of jobs) {
    if (!job.companyId || !job.company) continue
    const group = groups.get(job.companyId) ?? {
      id: job.companyId, name: job.company.name, color: job.company.color, perDay: countsDays(job.company.payType),
      earned: 0, tips: 0, count: 0, seconds: 0, pending: 0, dates: new Set<string>(),
    }
    group.earned += jobEarned(job)
    group.tips += job.tip
    group.count += 1
    group.seconds += job.duration
    if (job.paymentStatus === 'pending') group.pending += jobOwed(job)
    group.dates.add(job.date)
    groups.set(job.companyId, group)
  }
  return [...groups.values()]
    .map(({ dates, ...g }) => ({ ...g, days: dates.size, rate: ratePerHour(g.earned, g.seconds) }))
    .sort((a, b) => b.earned - a.earned)
}

// GET - Resumen del modo por pago: hoy, semana, mes, lo que falta por cobrar,
// los días de esta semana, las últimas 8 semanas y lo más destacado del mes.
// Con `?companyId=` es solo de esa compañía (o `none`: sin compañía).
export async function GET(request: NextRequest) {
  try {
    const authResult = await validateSession()
    if (!authResult.success) return authResult.response
    const userId = authResult.user.id
    const scope = companyWhere(parseCompanyIds(new URL(request.url).searchParams)) ?? {}

    const today = getFloridaDateString()
    const week = getPayPeriod(today, WEEK_STARTS_ON)
    const monthStart = `${today.slice(0, 7)}-01`
    const chartStart = addDaysToKey(week.start, -7 * (CHART_WEEKS - 1))
    const from = chartStart < monthStart ? chartStart : monthStart

    // Solo los trabajos cerrados: uno en curso no cuenta hasta que se cierre
    const [rows, pendingRows, companies] = await Promise.all([
      prisma.paymentEntry.findMany({
        where: { userId, ...COUNTED_JOBS, date: { gte: new Date(`${from}T00:00:00Z`) }, ...scope },
        include: jobInclude,
        orderBy: { startTime: 'asc' },
      }),
      prisma.paymentEntry.findMany({
        where: { userId, ...COUNTED_JOBS, paymentStatus: 'pending', ...scope },
        include: jobInclude,
        orderBy: { date: 'asc' },
      }),
      // La forma de pago de cada compañía: la de sus trabajos que no tienen una
      prisma.payCompany.findMany({ where: { userId }, select: { id: true, paymentMethod: true } }),
    ])
    const companyMethods = new Map(companies.map(company => [company.id, company.paymentMethod]))
    const jobs = rows.map(serializeJob)
    const pending = pendingRows.map(serializeJob)
    const monthJobs = jobs.filter(j => j.date >= monthStart)

    const weekDays = Array.from({ length: 7 }, (_, i) => {
      const date = addDaysToKey(week.start, i)
      const totals = summarizeJobs(jobs.filter(j => j.date === date))
      return { date, earned: totals.earned, tips: totals.tips, seconds: totals.seconds, count: totals.count }
    })
    const weeks = Array.from({ length: CHART_WEEKS }, (_, i) => {
      const start = addDaysToKey(chartStart, 7 * i)
      const end = addDaysToKey(start, 6)
      const totals = summarizeJobs(jobs.filter(j => inRange(j, start, end)))
      return { start, end, ...totals }
    })
    const best = monthJobs
      .filter(j => j.duration >= 15 * 60)
      .sort((a, b) => ratePerHour(jobEarned(b), b.duration) - ratePerHour(jobEarned(a), a.duration))[0] ?? null

    return NextResponse.json({
      success: true,
      data: {
        today: { date: today, ...summarizeJobs(jobs.filter(j => j.date === today)) },
        week: { start: week.start, end: week.end, ...summarizeJobs(jobs.filter(j => inRange(j, week.start, week.end))) },
        month: { start: monthStart, ...summarizeJobs(monthJobs) },
        pending: {
          ...summarizeJobs(pending),
          oldestDate: pending[0]?.date ?? null,
        },
        weekDays,
        weeks,
        byMethod: methodGroups(monthJobs, companyMethods),
        byCompany: companyGroups(monthJobs),
        bestJob: best,
      },
    })
  } catch (error) {
    console.error('Error getting payment summary:', error)
    return NextResponse.json({ success: false, error: 'Error al obtener el resumen' }, { status: 500 })
  }
}
