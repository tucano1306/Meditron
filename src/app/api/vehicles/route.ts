import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { validateSession } from '@/lib/auth-utils'
import { parseSince, parseVehicleInput, VEHICLE_LIMITS } from '@/lib/vehicle'
import { createVehicle, vehicleList } from '@/lib/vehicle-store'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// GET - Los vehículos del usuario, cuál usa y desde cuándo
export async function GET() {
  try {
    const authResult = await validateSession()
    if (!authResult.success) return authResult.response
    return NextResponse.json({ success: true, data: await vehicleList(authResult.user.id) })
  } catch (error) {
    console.error('Error listing vehicles:', error)
    return NextResponse.json({ success: false, error: 'No se pudieron leer los vehículos' }, { status: 500 })
  }
}

// POST - Registrar un vehículo: { make, model, year?, plate?, tankGallons, since?: { date, time? } }
// `since`: desde cuándo lo usa (sin él, lo registra para después). El primero se usa desde siempre.
export async function POST(request: NextRequest) {
  try {
    const authResult = await validateSession()
    if (!authResult.success) return authResult.response
    const userId = authResult.user.id

    const body = await request.json().catch(() => null)
    if (!body || typeof body !== 'object' || Array.isArray(body)) return NextResponse.json({ success: false, error: 'Datos inválidos' }, { status: 400 })
    const input = body as Record<string, unknown>
    const parsed = parseVehicleInput(input)
    if (!parsed.ok) return NextResponse.json({ success: false, error: parsed.error }, { status: 400 })
    let since: number | null = null
    if (input.since !== undefined && input.since !== null) {
      const at = parseSince(input.since)
      if (!at.ok) return NextResponse.json({ success: false, error: at.error }, { status: 400 })
      since = at.value
    }
    if (await prisma.vehicle.count({ where: { userId } }) >= VEHICLE_LIMITS.max) {
      return NextResponse.json({ success: false, error: `Puedes tener hasta ${VEHICLE_LIMITS.max} vehículos` }, { status: 400 })
    }

    const created = await createVehicle(userId, parsed.value, since)
    if (!created.ok) return NextResponse.json({ success: false, error: created.error }, { status: 400 })
    return NextResponse.json({ success: true, data: await vehicleList(userId) })
  } catch (error) {
    console.error('Error creating vehicle:', error)
    return NextResponse.json({ success: false, error: 'No se pudo guardar el vehículo' }, { status: 500 })
  }
}
