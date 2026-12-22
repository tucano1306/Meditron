// Trabajos que un error de la app pasó a otra compañía y que vuelven solos a la
// suya: no hay acceso a la base de datos de producción para moverlos a mano.
// Vuelven una vez, como al cambiar la compañía en su ventana: lo que pone la
// compañía de vuelta (su hora, sus horas garantizadas y el driving time de la
// nota) se pone y lo escrito a mano (como la propina) se queda.

import { prisma } from './prisma'
import { updateMonthSummary, updateWeekTotals } from './week-utils'
import { recalculateCompanyAmounts } from './pay-periods'
import { dateKeyToUTC, payScopeOf, rateFor, toDateKey, type Company } from './companies'
import { extrasOf, followGuide, guideExtras, guideOf } from './pay-guide'
import { hourlyAmount, round2 } from './job-pay'
import { plainName } from './vehicle-presets'

interface MisplacedJob {
  readonly jobNumber: string
  /** Día del trabajo (Florida) */
  readonly date: string
  /** Cómo empiezan los nombres de la compañía donde quedó y de la suya, sin mayúsculas, acentos, espacios ni signos */
  readonly from: string
  readonly to: string
  /** Hasta cuándo se busca: después ya no se toca (si alguien lo pasa luego a propósito, se queda) */
  readonly until: string
}

const MISPLACED: readonly MisplacedJob[] = [
  // Un toque doble al editarlo lo pasó a Technofuel, antes de que la tarjeta Compañía pidiera «Cambiar»
  { jobNumber: '271347', date: '2026-12-20', from: 'technofuel', to: 'larrys', until: '2027-01-31' },
]

/** Ya revisados en este servidor: no se buscan otra vez en cada petición */
const checked = new Set<string>()

const companyNamed = (companies: readonly Company[], prefix: string) =>
  companies.find(company => !company.archived && plainName(company.name).startsWith(prefix)) ?? null

/**
 * Devuelve a su compañía los trabajos de la lista que siguen en la otra. Si en
 * la suya ya hay uno con ese número ese día, no se toca (no se duplica). Un
 * fallo no corta la carga de las compañías: se intenta en la siguiente.
 */
export async function returnMisplacedJobs(userId: string, companies: readonly Company[]): Promise<void> {
  for (const job of MISPLACED) {
    const key = `${userId}:${job.jobNumber}:${job.date}`
    if (checked.has(key) || Date.now() > Date.parse(`${job.until}T23:59:59Z`)) continue
    const from = companyNamed(companies, job.from)
    const to = companyNamed(companies, job.to)
    try {
      if (from && to) await returnJob(userId, job, from, to)
      checked.add(key)
    } catch (error) {
      console.error(`No se pudo devolver el trabajo #${job.jobNumber} a ${to?.name}:`, error)
    }
  }
}

async function returnJob(userId: string, job: MisplacedJob, from: Company, to: Company): Promise<void> {
  const same = { userId, jobNumber: { contains: job.jobNumber }, date: dateKeyToUTC(job.date), endTime: { not: null } }
  const entry = await prisma.timeEntry.findFirst({ where: { ...same, companyId: from.id }, include: { week: { select: { year: true, month: true } } } })
  if (!entry) return
  if (await prisma.timeEntry.findFirst({ where: { ...same, companyId: to.id }, select: { id: true } })) return

  const dateKey = toDateKey(entry.date)
  const guided = { vehicle: entry.vehicle, note: entry.observation, seconds: entry.duration }
  const extras = followGuide(extrasOf(entry), guideExtras(guideOf(from, dateKey, entry.vehicle), guided), guideExtras(guideOf(to, dateKey, entry.vehicle), guided))
  // Sin overtime: su hora con lo acordado. Con overtime lo pone el recálculo de abajo
  const amount = payScopeOf(to, dateKey, entry.id).kind === 'entry'
    ? { calculatedAmount: round2(hourlyAmount(entry.duration, rateFor(to, dateKey, entry.vehicle), extras)) }
    : {}
  // Solo si sigue donde quedó: otra petición pudo devolverlo ya
  const { count } = await prisma.timeEntry.updateMany({
    where: { id: entry.id, userId, companyId: from.id },
    data: { companyId: to.id, ...extras, ...amount },
  })
  if (count === 0) return
  await updateWeekTotals(entry.weekId, userId)
  await updateMonthSummary(entry.week.year, entry.week.month, userId)
  await recalculateCompanyAmounts(userId, from, [dateKey])
  await recalculateCompanyAmounts(userId, to, [dateKey])
  console.log(`Trabajo #${job.jobNumber} devuelto de ${from.name} a ${to.name}`)
}
