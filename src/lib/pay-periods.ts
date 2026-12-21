import { entryCardFields, type EntryCardFields } from './entry-card'
import { prisma } from './prisma'
import { updateWeekTotals, updateMonthSummary } from './week-utils'
import {
  addDaysToKey,
  computeCompanyAmounts,
  dateKeyToUTC,
  overtimeRulesOf,
  payScopeOf,
  rateOf,
  ruleFor,
  toDateKey,
  type AmountInput,
  type Company,
  type PayRule,
} from './companies'
import { extrasPay, readPaidParts, type JobPayExtras, type PaidPart } from './job-pay'
import type { WeekPayment } from './week-payments'
import { payPeriodOf } from './pay-schedule'

type CompletedEntry = AmountInput & JobPayExtras & {
  calculatedAmount: number | null
  weekId: string
  week: { year: number; month: number }
}

async function findCompletedEntries(userId: string, companyId: string, from?: string, to?: string): Promise<CompletedEntry[]> {
  const date: { gte?: Date; lte?: Date } = {}
  if (from) date.gte = dateKeyToUTC(from)
  if (to) date.lte = dateKeyToUTC(to)
  const rows = await prisma.timeEntry.findMany({
    where: { userId, companyId, endTime: { not: null }, duration: { not: null }, ...(from || to ? { date } : {}) },
    select: {
      id: true, startTime: true, duration: true, date: true, vehicle: true, calculatedAmount: true, drivePay: true, gratuity: true, guaranteePay: true, weekId: true,
      week: { select: { year: true, month: true } },
    },
  })
  return rows.map(r => ({ ...r, date: toDateKey(r.date) }))
}

/** Guarda los montos nuevos y actualiza los totales de semanas y meses afectados. */
async function saveAmounts(userId: string, entries: CompletedEntry[], amounts: Record<string, number>) {
  const changed = entries.filter(e => {
    const amount = amounts[e.id]
    if (amount === undefined) return false
    return e.calculatedAmount === null || Math.abs(e.calculatedAmount - amount) > 0.0001
  })
  if (changed.length === 0) return

  await prisma.$transaction(
    changed.map(e => prisma.timeEntry.update({ where: { id: e.id }, data: { calculatedAmount: amounts[e.id] } }))
  )
  const weekIds = new Set(changed.map(e => e.weekId))
  const months = new Map(changed.map(e => [`${e.week.year}-${e.week.month}`, e.week]))
  for (const weekId of weekIds) await updateWeekTotals(weekId, userId)
  for (const { year, month } of months.values()) await updateMonthSummary(year, month, userId)
}

/**
 * Recalcula los trabajos con overtime (semanal o diario) cuyo grupo de cálculo
 * contiene alguno de esos días. Los trabajos por hora no se tocan: su monto se
 * fija al crearlos y el usuario puede ajustarlo a mano.
 */
export async function recalculateCompanyAmounts(userId: string, company: Company, dateKeys: string[]) {
  const scopes = dateKeys.map(key => payScopeOf(company, key, '')).filter(s => s.kind !== 'entry')
  if (scopes.length === 0) return

  const keys = new Set(scopes.map(s => s.key))
  const from = scopes.reduce((min, s) => (s.start < min ? s.start : min), scopes[0].start)
  const to = scopes.reduce((max, s) => (s.end > max ? s.end : max), scopes[0].end)
  const entries = (await findCompletedEntries(userId, company.id, from, to))
    .filter(e => keys.has(payScopeOf(company, e.date, e.id).key))

  // Las horas con su overtime, más el driving time, la propina y la garantía de horas de la compañía
  const computed = computeCompanyAmounts(company, entries)
  const amounts = Object.fromEntries(entries.map(e => [e.id, computed[e.id].amount + extrasPay(e)]))
  await saveAmounts(userId, entries, amounts)
}

/** Los trabajos que se tocaron: sus semanas y, por compañía, sus días */
export interface Touched {
  weekIds: Set<string>
  days: Map<string, Set<string>>
}

export function touch(touched: Touched, weekId: string, companyId: string | null, date: string): void {
  touched.weekIds.add(weekId)
  if (companyId) touched.days.set(companyId, (touched.days.get(companyId) ?? new Set()).add(date))
}

/** Pone al día el overtime y los totales de semanas y meses de los trabajos que se tocaron */
export async function refreshTotals(userId: string, companies: readonly Company[], touched: Touched): Promise<void> {
  for (const company of companies) {
    const days = touched.days.get(company.id)
    if (days) await recalculateCompanyAmounts(userId, company, [...days])
  }
  for (const weekId of touched.weekIds) await updateWeekTotals(weekId, userId)
  const months = new Set([...touched.days.values()].flatMap(days => [...days]).map(day => day.slice(0, 7)))
  for (const key of months) await updateMonthSummary(Number(key.slice(0, 4)), Number(key.slice(5, 7)), userId)
}

/**
 * Tras cambiar el esquema de pago o la semana de una compañía, recalcula los
 * trabajos desde `fromKey`. Con overtime se recalcula todo; por hora solo los
 * montos que seguían el cálculo automático (se respetan los ajustados a mano).
 */
export async function recalculateAfterCompanyChange(userId: string, before: Company, after: Company, fromKey: string) {
  // Desde 6 días antes: la semana que contiene `fromKey` se recalcula completa
  const entries = await findCompletedEntries(userId, after.id, addDaysToKey(fromKey, -6))
  if (entries.length === 0) return

  const oldAmounts = computeCompanyAmounts(before, entries)
  const newAmounts = computeCompanyAmounts(after, entries)
  const amounts: Record<string, number> = {}
  for (const e of entries) {
    const isHourly = payScopeOf(after, e.date, e.id).kind === 'entry'
    const extras = extrasPay(e)
    const followedFormula = e.calculatedAmount === null || Math.abs(e.calculatedAmount - oldAmounts[e.id].amount - extras) < 0.01
    if (!isHourly || followedFormula) amounts[e.id] = newAmounts[e.id].amount + extras
  }
  await saveAmounts(userId, entries, amounts)
}

// ── Semanas de pago ───────────────────────────────────────────────────────────

export interface PeriodEntry extends EntryCardFields {
  id: string
  startTime: string
  endTime: string | null
  /** Tiempo pagado (ya sin el break) */
  duration: number | null
  /** Break sin pago descontado, en segundos */
  breakSeconds: number
  date: string
  companyId: string | null
  jobNumber: string | null
  vehicle: string | null
  serviceType: string | null
  observation: string | null
  calculatedAmount: number | null
  paidAmount: number | null
  companyPaid: number | null
  correctionPending: boolean
  correctionNote: string | null
  correctionResolved: boolean
  correctionResolvedNote: string | null
  createdAt: string
  updatedAt: string
  /** Driving time y propina que paga la compañía (ya van en `amount`) */
  driveHours: number
  drivePay: number
  gratuity: number
  guaranteePay: number | null
  /** Lo que pagaron de cada parte según el reporte; null sin reporte */
  paidLines: PaidPart[] | null
  /** Desglose del pago de este trabajo dentro de su semana */
  regularSeconds: number
  overtimeSeconds: number
  amount: number
}

export interface PayPeriodSummary {
  companyId: string
  start: string
  end: string
  /** Regla vigente al empezar la semana (la que se muestra en el reporte) */
  rule: PayRule
  /** Trabajos terminados, en orden cronológico */
  entries: PeriodEntry[]
  totalSeconds: number
  regularSeconds: number
  overtimeSeconds: number
  regularPay: number
  overtimePay: number
  /** Driving time, propinas y garantía de horas que paga la compañía (aparte de las horas trabajadas) */
  extrasPay: number
  totalPay: number
  companyPaidTotal: number
  /** Break sin pago descontado en la semana, en segundos */
  breakSeconds: number
  hasRunningEntry: boolean
  /** Lo que pagó la empresa por la semana (null = aún no registrado) */
  payment: WeekPayment | null
}

type DbEntry = Awaited<ReturnType<typeof prisma.timeEntry.findMany>>[number]

function emptyPeriod(company: Company, start: string, end: string): PayPeriodSummary {
  return {
    companyId: company.id, start, end, rule: ruleFor(company, start), entries: [],
    totalSeconds: 0, regularSeconds: 0, overtimeSeconds: 0,
    regularPay: 0, overtimePay: 0, extrasPay: 0, totalPay: 0, companyPaidTotal: 0, breakSeconds: 0,
    hasRunningEntry: false, payment: null,
  }
}

function summarizePeriod(company: Company, start: string, end: string, entries: DbEntry[]): PayPeriodSummary {
  const summary = emptyPeriod(company, start, end)
  summary.hasRunningEntry = entries.some(e => e.endTime === null)

  const completed = entries
    .filter(e => e.endTime !== null && e.duration !== null)
    .sort((a, b) => a.startTime.getTime() - b.startTime.getTime())
  const computed = computeCompanyAmounts(company, completed.map(e => ({ ...e, date: toDateKey(e.date) })))

  for (const e of completed) {
    const dateKey = toDateKey(e.date)
    const scope = payScopeOf(company, dateKey, e.id)
    const duration = e.duration ?? 0
    const ot = overtimeRulesOf(scope.rule)
    const extras = extrasPay(e)
    // Por hora se respeta el monto guardado (puede estar ajustado a mano)
    const pay = ot
      ? { ...computed[e.id], amount: computed[e.id].amount + extras }
      : { regularSeconds: duration, overtimeSeconds: 0, amount: e.calculatedAmount ?? computed[e.id].amount + extras }
    const hoursPay = pay.amount - extras
    const regularPay = ot ? (pay.regularSeconds / 3600) * rateOf(scope.rule, company.trackVehicle ? e.vehicle : null) : hoursPay

    summary.entries.push({
      id: e.id,
      startTime: e.startTime.toISOString(),
      endTime: e.endTime?.toISOString() ?? null,
      duration: e.duration,
      breakSeconds: e.breakSeconds ?? 0,
      date: e.date.toISOString(),
      companyId: e.companyId,
      jobNumber: e.jobNumber,
      vehicle: e.vehicle,
      serviceType: e.serviceType,
      observation: e.observation,
      calculatedAmount: pay.amount,
      paidAmount: e.paidAmount,
      companyPaid: e.companyPaid,
      correctionPending: e.correctionPending,
      correctionNote: e.correctionNote,
      correctionResolved: e.correctionResolved,
      correctionResolvedNote: e.correctionResolvedNote,
      createdAt: e.createdAt.toISOString(),
      updatedAt: e.updatedAt.toISOString(),
      driveHours: e.driveHours,
      drivePay: e.drivePay,
      gratuity: e.gratuity,
      guaranteePay: e.guaranteePay,
      paidLines: readPaidParts(e.paidLines),
      ...entryCardFields(e),
      ...pay,
    })
    summary.totalSeconds += duration
    summary.regularSeconds += pay.regularSeconds
    summary.overtimeSeconds += pay.overtimeSeconds
    summary.regularPay += regularPay
    summary.overtimePay += hoursPay - regularPay
    summary.extrasPay += extras
    summary.totalPay += pay.amount
    summary.companyPaidTotal += e.companyPaid ?? 0
    summary.breakSeconds += e.breakSeconds ?? 0
  }
  return summary
}

type DbPayment = Awaited<ReturnType<typeof prisma.weekPayment.findMany>>[number]

export function serializePayment(p: DbPayment): WeekPayment {
  return {
    id: p.id,
    weekStart: toDateKey(p.weekStart),
    amount: p.amount,
    netAmount: p.netAmount,
    hours: p.hours,
    paidOn: toDateKey(p.paidOn),
    reference: p.reference,
    note: p.note,
  }
}

/** Pagos de la compañía; cada uno va a la semana que contiene su inicio */
async function findPayments(company: Company, from?: string, to?: string): Promise<WeekPayment[]> {
  const weekStart: { gte?: Date; lte?: Date } = {}
  if (from) weekStart.gte = dateKeyToUTC(from)
  if (to) weekStart.lte = dateKeyToUTC(to)
  const rows = await prisma.weekPayment.findMany({ where: { companyId: company.id, ...(from || to ? { weekStart } : {}) } })
  return rows.map(serializePayment)
}

/**
 * Pago del periodo. Si al cambiar la frecuencia quedaron varios pagos dentro de
 * un mismo periodo (p. ej. semanas que ahora son un mes), se suman.
 */
function paymentFor(payments: WeekPayment[], start: string, end: string): WeekPayment | null {
  const inPeriod = payments.filter(p => p.weekStart >= start && p.weekStart <= end)
  if (inPeriod.length <= 1) return inPeriod[0] ?? null
  const primary = inPeriod.find(p => p.weekStart === start) ?? inPeriod[0]
  const sum = (pick: (p: WeekPayment) => number | null) =>
    inPeriod.every(p => pick(p) === null) ? null : Math.round(inPeriod.reduce((total, p) => total + (pick(p) ?? 0), 0) * 100) / 100
  return {
    ...primary,
    amount: sum(p => p.amount) ?? 0,
    netAmount: sum(p => p.netAmount),
    hours: sum(p => p.hours),
    paidOn: inPeriod.reduce((last, p) => (p.paidOn > last ? p.paidOn : last), primary.paidOn),
  }
}

/**
 * Agrupa los trabajos de una compañía en sus periodos de pago (semana,
 * quincena o mes), del más reciente al más antiguo. `from`/`to` (YYYY-MM-DD)
 * limitan los periodos.
 */
export async function getPayPeriods(
  userId: string,
  company: Company,
  range: { from?: string; to?: string } = {}
): Promise<PayPeriodSummary[]> {
  const date: { gte?: Date; lte?: Date } = {}
  if (range.from) date.gte = dateKeyToUTC(payPeriodOf(company, range.from).start)
  if (range.to) date.lte = dateKeyToUTC(payPeriodOf(company, range.to).end)

  const [all, payments] = await Promise.all([
    prisma.timeEntry.findMany({
      where: { userId, companyId: company.id, ...(range.from || range.to ? { date } : {}) },
      orderBy: { startTime: 'asc' },
    }),
    findPayments(company, date.gte ? toDateKey(date.gte) : undefined, date.lte ? toDateKey(date.lte) : undefined),
  ])

  const groups = new Map<string, DbEntry[]>()
  for (const entry of all) {
    const { start } = payPeriodOf(company, toDateKey(entry.date))
    const list = groups.get(start) ?? []
    list.push(entry)
    groups.set(start, list)
  }

  return [...groups.entries()]
    .map(([start, entries]) => {
      const end = payPeriodOf(company, start).end
      return { ...summarizePeriod(company, start, end, entries), payment: paymentFor(payments, start, end) }
    })
    .sort((a, b) => b.start.localeCompare(a.start))
}

/** Periodo de pago concreto (aunque no tenga trabajos). */
export async function getSinglePayPeriod(userId: string, company: Company, dateKey: string): Promise<PayPeriodSummary> {
  const { start, end } = payPeriodOf(company, dateKey)
  const [period] = await getPayPeriods(userId, company, { from: start, to: end })
  if (period) return period
  // Sin horas pero quizá con el pago registrado
  return { ...emptyPeriod(company, start, end), payment: paymentFor(await findPayments(company, start, end), start, end) }
}
