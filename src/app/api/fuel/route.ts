import { NextRequest, NextResponse } from 'next/server'
import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { validateSession } from '@/lib/auth-utils'
import { countHits, recordHit } from '@/lib/rate-limit'
import { getFloridaDateString } from '@/lib/utils'
import { formOf, imagesFromForm } from '@/lib/image-upload'
import { fuelMonth, fuelSelect, fuelSummary, parseFuelInput, serializeFuel } from '@/lib/fuel-store'
import { MONTH_KEY, monthOf } from '@/lib/fuel'
import { MAX_TRIP_PHOTO_BYTES_PER_USER } from '@/lib/trip-photos'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** Tickets nuevos por usuario en un día */
const MAX_PER_DAY = 60

// GET - Gasto de hoy, la semana y el mes, y los tickets del mes pedido (?month=YYYY-MM)
export async function GET(request: NextRequest) {
  try {
    const authResult = await validateSession()
    if (!authResult.success) return authResult.response
    const userId = authResult.user.id

    const asked = new URL(request.url).searchParams.get('month')
    const current = monthOf(getFloridaDateString())
    const month = asked && MONTH_KEY.test(asked) && asked <= current ? asked : current
    const [summary, list] = await Promise.all([fuelSummary(userId), fuelMonth(userId, month)])
    return NextResponse.json({ success: true, data: { summary, month, currentMonth: current, ...list } })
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
    const parsed = parseFuelInput(body as Record<string, unknown>, false)
    if (!parsed.ok) return NextResponse.json({ success: false, error: parsed.error }, { status: 400 })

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
