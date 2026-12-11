// Servidor de los misceláneos del negocio que no son de un trabajo: validar lo
// que llega y traerlos por periodo.

import type { MiscExpense as MiscExpenseRow, Prisma } from '@prisma/client'
import { prisma } from './prisma'
import { dateKeyToUTC, toDateKey } from './date-keys'
import { getFloridaDateString } from './utils'
import { invalid, isDateKey, optionalText } from './input'
import { MISC_LIMITS, type MiscExpense } from './misc-expenses'

type Result<T> = { ok: true; value: T } | { ok: false; error: string }

/** Los de un periodo que se devuelven como lista (un mes alcanza de sobra) */
const LIST_LIMIT = 1000

export const miscSelect = { id: true, date: true, amount: true, note: true } satisfies Prisma.MiscExpenseSelect

export function serializeMisc(row: Pick<MiscExpenseRow, 'id' | 'date' | 'amount' | 'note'>): MiscExpense {
  return { id: row.id, date: toDateKey(row.date), amount: row.amount, note: row.note }
}

export interface MiscInput {
  date?: Date
  amount?: number
  note?: string
}

/** Datos de un misceláneo (crear o, con `partial`, corregir solo lo que viene) */
export function parseMiscInput(body: Record<string, unknown>, partial: boolean): Result<MiscInput> {
  const data: MiscInput = {}

  if (body.amount !== undefined || !partial) {
    const n = typeof body.amount === 'string' ? Number(body.amount) : body.amount
    if (typeof n !== 'number' || !Number.isFinite(n) || n <= 0) return { ok: false, error: 'Escribe cuánto gastaste' }
    if (n > MISC_LIMITS.amount) return { ok: false, error: invalid('El monto') }
    data.amount = Math.round(n * 100) / 100
  }
  if (body.date !== undefined || !partial) {
    if (!isDateKey(body.date)) return { ok: false, error: 'Fecha inválida' }
    if (body.date > getFloridaDateString()) return { ok: false, error: 'La fecha no puede ser en el futuro' }
    if (body.date < '2000-01-01') return { ok: false, error: 'Fecha inválida' }
    data.date = dateKeyToUTC(body.date)
  }
  if (body.note !== undefined || !partial) {
    const note = optionalText(body.note, 'En qué fue', MISC_LIMITS.note)
    if (!note.ok) return note
    if (!note.value) return { ok: false, error: 'Escribe en qué fue' }
    data.note = note.value
  }

  return { ok: true, value: data }
}

/** Los misceláneos entre dos días (inclusive), del más nuevo al más viejo */
export async function miscBetween(userId: string, start: string, end: string): Promise<MiscExpense[]> {
  const rows = await prisma.miscExpense.findMany({
    where: { userId, date: { gte: dateKeyToUTC(start), lte: dateKeyToUTC(end) } },
    select: miscSelect,
    orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
    take: LIST_LIMIT,
  })
  return rows.map(serializeMisc)
}

/** Lo que suman los misceláneos entre dos días (inclusive), sin traerlos */
export async function miscTotalBetween(userId: string, start: string, end: string): Promise<number> {
  const sum = await prisma.miscExpense.aggregate({
    where: { userId, date: { gte: dateKeyToUTC(start), lte: dateKeyToUTC(end) } },
    _sum: { amount: true },
  })
  return Math.round((sum._sum.amount ?? 0) * 100) / 100
}
