import { NextRequest, NextResponse } from 'next/server'
import { validateSession } from '@/lib/auth-utils'
import { getFloridaDateString } from '@/lib/utils'
import { fuelRange, isFuelPeriod } from '@/lib/fuel'
import { isDateKey } from '@/lib/input'
import { tripExpenseSummary, tripExpensesBetween } from '@/lib/trip-expenses-store'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// GET - Tolls, parking y misceláneos que anotaste en tus trabajos (y los
// misceláneos del negocio anotados aparte): lo de hoy, la semana y el mes, y
// los trabajos y misceláneos del periodo pedido
// (?period=day|week|month&date=YYYY-MM-DD; por defecto el mes en curso)
export async function GET(request: NextRequest) {
  try {
    const authResult = await validateSession()
    if (!authResult.success) return authResult.response
    const userId = authResult.user.id

    const params = new URL(request.url).searchParams
    const today = getFloridaDateString()
    const askedPeriod = params.get('period')
    const askedDate = params.get('date')
    const period = isFuelPeriod(askedPeriod) ? askedPeriod : 'month'
    const date = isDateKey(askedDate) && askedDate <= today ? askedDate : today
    const { start, end } = fuelRange(period, date)

    const [summary, list] = await Promise.all([tripExpenseSummary(userId), tripExpensesBetween(userId, start, end)])
    return NextResponse.json({ success: true, data: { summary, period, date, start, end, today, ...list } })
  } catch (error) {
    console.error('Error listing trip expenses:', error)
    return NextResponse.json({ success: false, error: 'Error al obtener los gastos del viaje' }, { status: 500 })
  }
}
