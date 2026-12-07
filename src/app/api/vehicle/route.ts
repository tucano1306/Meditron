import { NextRequest, NextResponse } from 'next/server'
import { validateSession } from '@/lib/auth-utils'
import { parseVehicleInput } from '@/lib/vehicle'
import { getVehicle, saveVehicle } from '@/lib/vehicle-store'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// El vehículo en uso (la lista de vehículos está en /api/vehicles)

// GET - El vehículo en uso (null si no ha registrado ninguno)
export async function GET() {
  try {
    const authResult = await validateSession()
    if (!authResult.success) return authResult.response
    return NextResponse.json({ success: true, data: await getVehicle(authResult.user.id) })
  } catch (error) {
    console.error('Error reading vehicle:', error)
    return NextResponse.json({ success: false, error: 'No se pudo leer el vehículo' }, { status: 500 })
  }
}

// PUT - Corregir el vehículo en uso (o registrar el primero): { make, model, year?, plate?, tankGallons }
export async function PUT(request: NextRequest) {
  try {
    const authResult = await validateSession()
    if (!authResult.success) return authResult.response

    const body = await request.json().catch(() => null)
    if (!body || typeof body !== 'object') return NextResponse.json({ success: false, error: 'Datos inválidos' }, { status: 400 })
    const parsed = parseVehicleInput(body as Record<string, unknown>)
    if (!parsed.ok) return NextResponse.json({ success: false, error: parsed.error }, { status: 400 })
    return NextResponse.json({ success: true, data: await saveVehicle(authResult.user.id, parsed.value) })
  } catch (error) {
    console.error('Error saving vehicle:', error)
    return NextResponse.json({ success: false, error: 'No se pudo guardar el vehículo' }, { status: 500 })
  }
}
