import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { validateSession } from '@/lib/auth-utils'
import { getFloridaDateString } from '@/lib/utils'
import { fuelRange, isFuelPeriod } from '@/lib/fuel'
import { isDateKey } from '@/lib/input'
import { parsePersonalInput, personalBetween, personalSelect, personalSummary, serializePersonal } from '@/lib/personal-expense-store'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// GET - Gastos personales: lo de hoy, la semana y el mes, y los del periodo
// pedido (?period=day|week|month&date=YYYY-MM-DD; por defecto la semana en curso)
export async function GET(request: NextRequest) {
  try {
    const authResult = await validateSession()
    if (!authResult.success) return authResult.response
    const userId = authResult.user.id

    const params = new URL(request.url).searchParams
    const today = getFloridaDateString()
    const askedPeriod = params.get('period')
    const askedDate = params.get('date')
    const period = isFuelPeriod(askedPeriod) ? askedPeriod : 'week'
    const date = isDateKey(askedDate) && askedDate <= today ? askedDate : today
    const { start, end } = fuelRange(period, date)

    const [summary, list] = await Promise.all([personalSummary(userId), personalBetween(userId, start, end)])
    return NextResponse.json({ success: true, data: { summary, period, date, start, end, today, ...list } })
  } catch (error) {
    console.error('Error listing personal expenses:', error)
    return NextResponse.json({ success: false, error: 'Error al obtener los gastos personales' }, { status: 500 })
  }
}

// POST - Anotar un gasto personal
export async function POST(request: NextRequest) {
  try {
    const authResult = await validateSession()
    if (!authResult.success) return authResult.response

    const body = await request.json().catch(() => null)
    if (!body || typeof body !== 'object' || Array.isArray(body)) return NextResponse.json({ success: false, error: 'Datos inválidos' }, { status: 400 })
    const parsed = parsePersonalInput(body as Record<string, unknown>, false)
    if (!parsed.ok) return NextResponse.json({ success: false, error: parsed.error }, { status: 400 })
    const { date, amount, category, note } = parsed.value
    if (!date || amount === undefined || !category) return NextResponse.json({ success: false, error: 'Datos inválidos' }, { status: 400 })

    const row = await prisma.personalExpense.create({
      data: { userId: authResult.user.id, date, amount, category, note: note ?? null },
      select: personalSelect,
    })
    return NextResponse.json({ success: true, data: serializePersonal(row) }, { status: 201 })
  } catch (error) {
    console.error('Error creating personal expense:', error)
    return NextResponse.json({ success: false, error: 'No se pudo guardar el gasto' }, { status: 500 })
  }
}
