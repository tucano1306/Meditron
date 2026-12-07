import { NextRequest, NextResponse } from 'next/server'
import { validateSession } from '@/lib/auth-utils'
import { isDateKey } from '@/lib/input'
import { getFloridaDateString } from '@/lib/utils'
import { parseMeterInput } from '@/lib/trip-meter'
import { saveDayMeter } from '@/lib/day-meter-store'
import { dayMeterSummary } from '@/lib/fuel-tank-store'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** Día de una jornada: una fecha válida que no sea del futuro */
function jornadaDate(value: unknown): string | null {
  return isDateKey(value) && value <= getFloridaDateString() ? value : null
}

// GET ?date=YYYY-MM-DD - El Trip del tablero de esa jornada y la parte de cada trabajo del día
export async function GET(request: NextRequest) {
  try {
    const authResult = await validateSession()
    if (!authResult.success) return authResult.response
    const date = jornadaDate(request.nextUrl.searchParams.get('date') ?? getFloridaDateString())
    if (!date) return NextResponse.json({ success: false, error: 'Fecha inválida' }, { status: 400 })
    return NextResponse.json({ success: true, data: await dayMeterSummary(authResult.user.id, date) })
  } catch (error) {
    console.error('Error getting day meter:', error)
    return NextResponse.json({ success: false, error: 'Error al cargar el Trip del día' }, { status: 500 })
  }
}

// PUT { date, start?, end? } - Guarda las lecturas que vienen (null = borrarla)
export async function PUT(request: NextRequest) {
  try {
    const authResult = await validateSession()
    if (!authResult.success) return authResult.response
    const userId = authResult.user.id

    const body = await request.json().catch(() => null)
    if (!body || typeof body !== 'object' || Array.isArray(body)) return NextResponse.json({ success: false, error: 'Datos inválidos' }, { status: 400 })
    const date = jornadaDate(body.date)
    if (!date) return NextResponse.json({ success: false, error: 'Fecha inválida' }, { status: 400 })
    const parsed = parseMeterInput(body)
    if (!parsed.ok) return NextResponse.json({ success: false, error: parsed.error }, { status: 400 })

    await saveDayMeter(userId, date, parsed.value)
    return NextResponse.json({ success: true, data: await dayMeterSummary(userId, date) })
  } catch (error) {
    console.error('Error saving day meter:', error)
    return NextResponse.json({ success: false, error: 'Error al guardar el Trip del día' }, { status: 500 })
  }
}
