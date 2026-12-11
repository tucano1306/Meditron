// Servidor de los gastos personales: validar lo que llega, listarlos por
// periodo y sumar lo de hoy, la semana y el mes.

import type { PersonalExpense as PersonalExpenseRow, Prisma } from '@prisma/client'
import { prisma } from './prisma'
import { dateKeyToUTC, toDateKey } from './date-keys'
import { getFloridaDateString } from './utils'
import { currentPeriods } from './fuel'
import { invalid, isDateKey, optionalText } from './input'
import { isPersonalCategory, sumPersonal, type PersonalCategory, type PersonalExpense, type PersonalSummary, type PersonalTotals } from './personal-expenses'

type Result<T> = { ok: true; value: T } | { ok: false; error: string }

const MAX_AMOUNT = 100_000
const NOTE_MAX = 120
/** Los gastos de un periodo que se devuelven como lista (un mes alcanza de sobra) */
const LIST_LIMIT = 1000

export const personalSelect = { id: true, date: true, amount: true, category: true, note: true } satisfies Prisma.PersonalExpenseSelect

export function serializePersonal(row: Pick<PersonalExpenseRow, 'id' | 'date' | 'amount' | 'category' | 'note'>): PersonalExpense {
  return {
    id: row.id,
    date: toDateKey(row.date),
    amount: row.amount,
    category: isPersonalCategory(row.category) ? row.category : 'other',
    note: row.note,
  }
}

export interface PersonalInput {
  date?: Date
  amount?: number
  category?: PersonalCategory
  note?: string | null
}

/** Datos de un gasto (crear o, con `partial`, corregir solo lo que viene) */
export function parsePersonalInput(body: Record<string, unknown>, partial: boolean): Result<PersonalInput> {
  const data: PersonalInput = {}

  if (body.amount !== undefined || !partial) {
    const n = typeof body.amount === 'string' ? Number(body.amount) : body.amount
    if (typeof n !== 'number' || !Number.isFinite(n) || n <= 0) return { ok: false, error: 'Escribe cuánto gastaste' }
    if (n > MAX_AMOUNT) return { ok: false, error: invalid('El monto') }
    data.amount = Math.round(n * 100) / 100
  }
  if (body.category !== undefined || !partial) {
    if (!isPersonalCategory(body.category)) return { ok: false, error: 'Elige en qué gastaste' }
    data.category = body.category
  }
  if (body.date !== undefined || !partial) {
    if (!isDateKey(body.date)) return { ok: false, error: 'Fecha inválida' }
    if (body.date > getFloridaDateString()) return { ok: false, error: 'La fecha no puede ser en el futuro' }
    if (body.date < '2000-01-01') return { ok: false, error: 'Fecha inválida' }
    data.date = dateKeyToUTC(body.date)
  }
  const note = optionalText(body.note, 'La nota', NOTE_MAX)
  if (!note.ok) return note
  if (note.value !== undefined) data.note = note.value || null

  return { ok: true, value: data }
}

/** Los gastos entre dos días (inclusive), del más nuevo al más viejo, y lo que suman */
export async function personalBetween(userId: string, start: string, end: string): Promise<{ expenses: PersonalExpense[]; totals: PersonalTotals }> {
  const rows = await prisma.personalExpense.findMany({
    where: { userId, date: { gte: dateKeyToUTC(start), lte: dateKeyToUTC(end) } },
    select: personalSelect,
    orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
    take: LIST_LIMIT,
  })
  const expenses = rows.map(serializePersonal)
  return { expenses, totals: await personalTotalsBetween(userId, start, end) }
}

/** Lo que suman los gastos entre dos días (inclusive), sin traerlos */
export async function personalTotalsBetween(userId: string, start: string, end: string): Promise<PersonalTotals> {
  const groups = await prisma.personalExpense.groupBy({
    by: ['category'],
    where: { userId, date: { gte: dateKeyToUTC(start), lte: dateKeyToUTC(end) } },
    _sum: { amount: true },
    _count: { _all: true },
  })
  const totals = sumPersonal([])
  for (const group of groups) {
    const category = isPersonalCategory(group.category) ? group.category : 'other'
    const amount = Math.round((group._sum.amount ?? 0) * 100) / 100
    totals[category] = Math.round((totals[category] + amount) * 100) / 100
    totals.total = Math.round((totals.total + amount) * 100) / 100
    totals.count += group._count._all
  }
  return totals
}

/** Hoy, la semana (lunes a domingo) y el mes en curso */
export async function personalSummary(userId: string): Promise<PersonalSummary> {
  const periods = currentPeriods(getFloridaDateString())
  const rows = await prisma.personalExpense.findMany({
    where: { userId, date: { gte: dateKeyToUTC(periods.from), lte: dateKeyToUTC(periods.to) } },
    select: { date: true, amount: true, category: true },
  })
  const expenses = rows.map(row => ({ date: toDateKey(row.date), amount: row.amount, category: isPersonalCategory(row.category) ? row.category : 'other' as const }))
  const within = ({ start, end }: { start: string; end: string }) => sumPersonal(expenses.filter(e => e.date >= start && e.date <= end))
  return { today: within(periods.today), week: within(periods.week), month: within(periods.month) }
}
