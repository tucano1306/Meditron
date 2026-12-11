import { NextRequest, NextResponse } from 'next/server'
import { validateSession } from '@/lib/auth-utils'
import { getFloridaDateString } from '@/lib/utils'
import { isDateKey } from '@/lib/input'
import { weekReport } from '@/lib/week-report-store'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// GET - Reporte de la semana (lunes a domingo) que contiene ?date=YYYY-MM-DD
// (por defecto la de hoy): lo ganado, los gastos del viaje con el parking fijo
// y los gastos personales, con los de la semana anterior para comparar
export async function GET(request: NextRequest) {
  try {
    const authResult = await validateSession()
    if (!authResult.success) return authResult.response

    const asked = new URL(request.url).searchParams.get('date')
    const today = getFloridaDateString()
    const date = isDateKey(asked) && asked <= today && asked >= '2000-01-01' ? asked : today
    return NextResponse.json({ success: true, data: await weekReport(authResult.user.id, date) })
  } catch (error) {
    console.error('Error building week report:', error)
    return NextResponse.json({ success: false, error: 'Error al armar el reporte de la semana' }, { status: 500 })
  }
}
