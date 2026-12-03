import { NextRequest, NextResponse } from 'next/server'
import { validateSession } from '@/lib/auth-utils'
import { canHaveDriver, fareCompanyOf, saveFareJob } from '@/lib/fare-jobs'
import { parseFareJobDetails } from '@/lib/fare-store'
import { cleanJobNumber } from '@/lib/fare-share'
import { TRIP_PLACE_MAX } from '@/lib/input'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/
const TIME = /^\d{2}:\d{2}$/

function optionalText(value: unknown, max: number): string | null {
  return typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : null
}

// POST - Guarda un trabajo de una compañía de % con su tarifa (lo que te toca se
// calcula aquí con tus porcentajes). Con `existingId` la tarifa se agrega al
// trabajo que ya tienes (p. ej. el del cronómetro).
export async function POST(request: NextRequest) {
  try {
    const authResult = await validateSession()
    if (!authResult.success) return authResult.response
    const userId = authResult.user.id

    const body = await request.json().catch(() => null) as Record<string, unknown> | null
    if (!body || typeof body !== 'object' || Array.isArray(body)) return NextResponse.json({ success: false, error: 'Datos inválidos' }, { status: 400 })
    const company = await fareCompanyOf(userId, body.companyId)
    if (!company) return NextResponse.json({ success: false, error: 'Elige una compañía que paga un % de cada viaje' }, { status: 404 })

    const details = parseFareJobDetails(body, canHaveDriver(company.settings))
    if (!details.ok) return NextResponse.json({ success: false, error: details.error }, { status: 400 })

    const existingId = typeof body.existingId === 'string' && body.existingId.length <= 40 ? body.existingId : null
    const times = ['date', 'start', 'end'] as const
    const sendsTime = times.some(key => body[key] !== undefined && body[key] !== null)
    if (sendsTime) {
      if (typeof body.date !== 'string' || !DATE_KEY.test(body.date)) return NextResponse.json({ success: false, error: 'Fecha inválida' }, { status: 400 })
      if (typeof body.start !== 'string' || !TIME.test(body.start) || typeof body.end !== 'string' || !TIME.test(body.end)) {
        return NextResponse.json({ success: false, error: 'Hora de inicio o fin inválida' }, { status: 400 })
      }
    }

    const saved = await saveFareJob(userId, company, {
      existingId,
      ...(sendsTime ? { date: body.date as string, start: body.start as string, end: body.end as string } : {}),
      jobNumber: cleanJobNumber(body.jobNumber),
      vehicle: optionalText(body.vehicle, 30),
      pickup: optionalText(body.pickup, TRIP_PLACE_MAX),
      dropoff: optionalText(body.dropoff, TRIP_PLACE_MAX),
      tip: body.tip,
      details: details.value,
    })
    if (!saved.ok) return NextResponse.json({ success: false, error: saved.error }, { status: saved.status ?? 400 })
    return NextResponse.json({ success: true, data: saved.value })
  } catch (error) {
    console.error('Error saving fare job:', error)
    return NextResponse.json({ success: false, error: 'Error al guardar el trabajo' }, { status: 500 })
  }
}
