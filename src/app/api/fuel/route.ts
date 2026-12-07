import { NextRequest, NextResponse } from 'next/server'
import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { validateSession } from '@/lib/auth-utils'
import { countHits, recordHit } from '@/lib/rate-limit'
import { getFloridaDateString } from '@/lib/utils'
import { formOf, imagesFromForm } from '@/lib/image-upload'
import { fuelBetween, fuelSelect, fuelSummary, parseFuelInput, serializeFuel, ticketVehicleId } from '@/lib/fuel-store'
import { fuelRange, isFuelPeriod, MONTH_KEY, monthOf, withTipsFrom } from '@/lib/fuel'
import { isDateKey } from '@/lib/input'
import { MAX_TRIP_PHOTO_BYTES_PER_USER } from '@/lib/trip-photos'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** Tickets nuevos por usuario en un día */
const MAX_PER_DAY = 60

// GET - Gasto y lo ganado hoy, en la semana y en el mes, y los tickets del
// periodo pedido: ?period=day|week|month&date=YYYY-MM-DD (por defecto el mes en
// curso). ?month=YYYY-MM sigue funcionando. ?tips=without: lo ganado sin la propina cash.
export async function GET(request: NextRequest) {
  try {
    const authResult = await validateSession()
    if (!authResult.success) return authResult.response
    const userId = authResult.user.id

    const params = new URL(request.url).searchParams
    const today = getFloridaDateString()
    const askedMonth = params.get('month')
    const askedPeriod = params.get('period')
    const askedDate = params.get('date')
    const period = isFuelPeriod(askedPeriod) ? askedPeriod : 'month'
    let date = isDateKey(askedDate) && askedDate <= today ? askedDate : today
    if (!askedDate && askedMonth && MONTH_KEY.test(askedMonth) && askedMonth <= monthOf(today)) date = `${askedMonth}-01`
    const { start, end } = fuelRange(period, date)
    const withTips = withTipsFrom(params)

    const [summary, list] = await Promise.all([fuelSummary(userId, withTips), fuelBetween(userId, start, end, withTips)])
    return NextResponse.json({
      success: true,
      data: { summary, period, date, start, end, today, month: monthOf(date), currentMonth: monthOf(today), ...list },
    })
  } catch (error) {
    console.error('Error listing fuel:', error)
    return NextResponse.json({ success: false, error: 'Error al obtener la gasolina' }, { status: 500 })
  }
}

// POST - Guardar un ticket. Formulario con `data` (JSON) y la foto opcional `receipt`
export async function POST(request: NextRequest) {
  try {
    const authResult = await validateSession()
    if (!authResult.success) return authResult.response
    const userId = authResult.user.id

    const form = await formOf(request)
    const raw = form?.get('data')
    if (!form || typeof raw !== 'string') return NextResponse.json({ success: false, error: 'Datos inválidos' }, { status: 400 })
    let body: unknown
    try {
      body = JSON.parse(raw)
    } catch {
      return NextResponse.json({ success: false, error: 'Datos inválidos' }, { status: 400 })
    }
    if (!body || typeof body !== 'object' || Array.isArray(body)) return NextResponse.json({ success: false, error: 'Datos inválidos' }, { status: 400 })
    const input = body as Record<string, unknown>
    const parsed = parseFuelInput(input, false)
    if (!parsed.ok) return NextResponse.json({ success: false, error: parsed.error }, { status: 400 })
    // El vehículo elegido o, si no eligió, el que estaba en uso a esa hora
    const vehicle = await ticketVehicleId(userId, input.vehicleId, input.date as string, typeof input.time === 'string' && input.time ? input.time : null)
    if (!vehicle.ok) return NextResponse.json({ success: false, error: vehicle.error }, { status: 400 })
    parsed.value.vehicleId = vehicle.value

    let receipt: { receipt: Buffer; receiptMime: string; receiptSize: number } | null = null
    if (form.getAll('receipt').length > 0) {
      const images = await imagesFromForm(form, 'receipt', 1)
      if (!images.ok) return NextResponse.json({ success: false, error: images.error }, { status: images.status })
      const { bytes, mimeType } = images.value[0]
      const stored = await prisma.fuelExpense.aggregate({ where: { userId }, _sum: { receiptSize: true } })
      if ((stored._sum.receiptSize ?? 0) + bytes.byteLength > MAX_TRIP_PHOTO_BYTES_PER_USER) {
        return NextResponse.json({ success: false, error: 'Ya no hay espacio para más fotos de tickets. Guárdalo sin la foto o borra tickets viejos.' }, { status: 413 })
      }
      receipt = { receipt: Buffer.from(bytes), receiptMime: mimeType, receiptSize: bytes.byteLength }
    }

    const key = `fuel-add:${userId}`
    if (await countHits(key, 24 * 3600 * 1000) >= MAX_PER_DAY) {
      return NextResponse.json({ success: false, error: 'Llegaste al máximo de tickets por hoy' }, { status: 429 })
    }
    await recordHit(key)

    const row = await prisma.fuelExpense.create({
      data: { ...(parsed.value as Prisma.FuelExpenseUncheckedCreateInput), ...receipt, userId },
      select: fuelSelect,
    })
    return NextResponse.json({ success: true, data: serializeFuel(row) })
  } catch (error) {
    console.error('Error creating fuel expense:', error)
    return NextResponse.json({ success: false, error: 'Error al guardar el ticket' }, { status: 500 })
  }
}
