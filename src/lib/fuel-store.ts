// Servidor de los gastos de gasolina: validar lo que llega, convertir la fila
// a lo que usa la app y sumar el gasto de hoy, la semana y el mes. Solo servidor.

import type { FuelExpense as FuelRow, Prisma } from '@prisma/client'
import { prisma } from './prisma'
import { dateKeyToUTC, getPayPeriod, toDateKey } from './companies'
import { getFloridaDateString } from './utils'
import { isDateKey } from './input'
import { earnedBetween, earningsByDay } from './earnings-store'
import { emptyTotals, FUEL_LIMITS, fuelRange, isTankLevel, type FuelBalance, type FuelExpense, type FuelSummary, type FuelTotals } from './fuel'
import { fillInstant } from './fuel-tanks'
import { vehicleAt } from './vehicle'
import { ownsVehicle, vehicleFleet } from './vehicle-store'

type Result<T> = { ok: true; value: T } | { ok: false; error: string }

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/

/** Columnas que se leen en las listas (nunca la foto) */
export const fuelSelect = {
  id: true, date: true, time: true, station: true, gallons: true, pricePerGallon: true,
  total: true, fuelType: true, fullTank: true, tankLevel: true, note: true, receiptSize: true, vehicleId: true,
} satisfies Prisma.FuelExpenseSelect

type FuelListRow = Pick<FuelRow, keyof typeof fuelSelect>

export function serializeFuel(row: FuelListRow): FuelExpense {
  return {
    id: row.id,
    date: toDateKey(row.date),
    time: row.time,
    station: row.station,
    gallons: row.gallons,
    pricePerGallon: row.pricePerGallon,
    total: row.total,
    fuelType: row.fuelType,
    fullTank: row.fullTank,
    tankLevel: row.fullTank ? null : row.tankLevel,
    note: row.note,
    hasReceipt: row.receiptSize > 0,
    vehicleId: row.vehicleId,
  }
}

const ID = /^[a-z0-9]{10,40}$/i

function numberIn(value: unknown, label: string, min: number, max: number, digits: number, required: boolean): Result<number | null> {
  if (value === undefined || value === null || value === '') {
    return required ? { ok: false, error: `${label} es obligatorio` } : { ok: true, value: null }
  }
  const n = typeof value === 'string' ? Number(value) : value
  if (typeof n !== 'number' || !Number.isFinite(n) || n < min || n > max) return { ok: false, error: `Revisa ${label.toLowerCase()}` }
  return { ok: true, value: Number(n.toFixed(digits)) }
}

function textIn(value: unknown, label: string, max: number): Result<string | null> {
  if (value === undefined || value === null) return { ok: true, value: null }
  if (typeof value !== 'string') return { ok: false, error: `Revisa ${label.toLowerCase()}` }
  const text = value.replaceAll(/\s+/g, ' ').trim()
  if (text.length > max) return { ok: false, error: `${label}: máximo ${max} caracteres` }
  return { ok: true, value: text || null }
}

/**
 * Datos de un ticket (crear o editar). Con `partial` solo se validan los campos
 * que vienen. No se aceptan días en el futuro.
 */
export function parseFuelInput(body: Record<string, unknown>, partial: boolean): Result<Prisma.FuelExpenseUncheckedUpdateInput> {
  const data: Prisma.FuelExpenseUncheckedUpdateInput = {}

  if (body.date !== undefined || !partial) {
    if (!isDateKey(body.date)) return { ok: false, error: 'Fecha inválida' }
    if (body.date > getFloridaDateString()) return { ok: false, error: 'La fecha no puede ser en el futuro' }
    data.date = new Date(`${body.date}T00:00:00Z`)
  }
  if (body.time !== undefined) {
    if (body.time !== null && body.time !== '' && (typeof body.time !== 'string' || !TIME.test(body.time))) return { ok: false, error: 'Hora inválida' }
    data.time = body.time || null
  }
  if (body.fullTank !== undefined) {
    if (typeof body.fullTank !== 'boolean') return { ok: false, error: 'Indica si llenaste el tanque' }
    data.fullTank = body.fullTank
  }
  // La aguja solo cuenta en una recarga a medias; al llenar el tanque se borra
  if (body.fullTank === true) {
    data.tankLevel = null
  } else if (body.tankLevel !== undefined) {
    if (body.tankLevel !== null && !isTankLevel(body.tankLevel)) return { ok: false, error: 'Revisa hasta dónde quedó la aguja' }
    data.tankLevel = body.tankLevel
  }
  if (body.total !== undefined || !partial) {
    const total = numberIn(body.total, 'El total', 0.01, FUEL_LIMITS.total, 2, true)
    if (!total.ok) return total
    data.total = total.value as number
  }
  const numbers: ['gallons' | 'pricePerGallon', string, number, number][] = [
    ['gallons', 'Los galones', FUEL_LIMITS.gallons, 3],
    ['pricePerGallon', 'El precio por galón', FUEL_LIMITS.price, 3],
  ]
  for (const [key, label, max, digits] of numbers) {
    if (body[key] === undefined) continue
    const value = numberIn(body[key], label, 0.001, max, digits, false)
    if (!value.ok) return value
    data[key] = value.value
  }
  const texts: ['station' | 'fuelType' | 'note', string, number][] = [
    ['station', 'La estación', FUEL_LIMITS.station],
    ['fuelType', 'El tipo de gasolina', FUEL_LIMITS.fuelType],
    ['note', 'La nota', FUEL_LIMITS.note],
  ]
  for (const [key, label, max] of texts) {
    if (body[key] === undefined) continue
    const value = textIn(body[key], label, max)
    if (!value.ok) return value
    data[key] = value.value
  }
  // El vehículo (que sea del usuario se revisa en la ruta)
  if (body.vehicleId !== undefined && body.vehicleId !== null) {
    if (typeof body.vehicleId !== 'string' || !ID.test(body.vehicleId)) return { ok: false, error: 'Revisa el vehículo' }
    data.vehicleId = body.vehicleId
  }
  return { ok: true, value: data }
}

/**
 * El vehículo de un ticket: el que eligió (si es suyo) o, si no eligió, el que
 * estaba en uso cuando echó la gasolina. null si no tiene vehículos.
 */
export async function ticketVehicleId(userId: string, chosen: unknown, date: string, time: string | null): Promise<Result<string | null>> {
  if (typeof chosen === 'string') {
    return await ownsVehicle(userId, chosen) ? { ok: true, value: chosen } : { ok: false, error: 'Ese vehículo no es tuyo' }
  }
  const { uses } = await vehicleFleet(userId)
  return { ok: true, value: vehicleAt(uses, fillInstant(date, time)) }
}

function addTo(totals: FuelTotals, row: { total: number; gallons: number | null }) {
  totals.total += row.total
  totals.gallons += row.gallons ?? 0
  totals.count += 1
}

function rounded(totals: FuelTotals): FuelTotals {
  return { total: Math.round(totals.total * 100) / 100, gallons: Math.round(totals.gallons * 1000) / 1000, count: totals.count }
}

/** Gasto de hoy, de la semana (lunes a domingo) y del mes en curso, y lo ganado en cada uno */
export async function fuelSummary(userId: string, withTips = true): Promise<FuelSummary> {
  const today = getFloridaDateString()
  const week = getPayPeriod(today, 1)
  const month = fuelRange('month', today)
  const from = week.start < month.start ? week.start : month.start
  const to = week.end > month.end ? week.end : month.end
  const [rows, earnings] = await Promise.all([
    prisma.fuelExpense.findMany({
      where: { userId, date: { gte: dateKeyToUTC(from), lte: dateKeyToUTC(to) } },
      select: { date: true, total: true, gallons: true },
    }),
    earningsByDay(userId, from, to, withTips),
  ])
  const balance =(totals: FuelTotals, start: string, end: string): FuelBalance => ({
    ...rounded(totals),
    earned: earnedBetween(earnings.earned, start, end),
    fuelBack: earnedBetween(earnings.fuelBack, start, end),
  })
  const summary = { today: emptyTotals(), week: emptyTotals(), month: emptyTotals() }
  for (const row of rows) {
    const key = toDateKey(row.date)
    if (key === today) addTo(summary.today, row)
    if (key >= week.start && key <= week.end) addTo(summary.week, row)
    if (key >= month.start && key <= month.end) addTo(summary.month, row)
  }
  return {
    today: balance(summary.today, today, today),
    week: balance(summary.week, week.start, week.end),
    month: balance(summary.month, month.start, month.end),
    weekStart: week.start,
  }
}

/** Tickets entre dos días (inclusive), del más nuevo al más viejo, y lo ganado en esos días */
export async function fuelBetween(userId: string, start: string, end: string, withTips = true): Promise<{ items: FuelExpense[]; totals: FuelBalance }> {
  const [rows, earnings] = await Promise.all([
    prisma.fuelExpense.findMany({
      where: { userId, date: { gte: dateKeyToUTC(start), lte: dateKeyToUTC(end) } },
      select: fuelSelect,
      orderBy: [{ date: 'desc' }, { time: 'desc' }, { createdAt: 'desc' }],
      take: FUEL_LIMITS.perMonth,
    }),
    earningsByDay(userId, start, end, withTips),
  ])
  const totals = emptyTotals()
  for (const row of rows) addTo(totals, row)
  return {
    items: rows.map(serializeFuel),
    totals: {
      ...rounded(totals),
      earned: earnedBetween(earnings.earned, start, end),
      fuelBack: earnedBetween(earnings.fuelBack, start, end),
    },
  }
}
