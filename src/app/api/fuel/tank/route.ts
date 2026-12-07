import { NextRequest, NextResponse } from 'next/server'
import { validateSession } from '@/lib/auth-utils'
import { FUEL_LIMITS } from '@/lib/fuel'
import { setTankCapacity, tankInfo } from '@/lib/fuel-tank-store'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// GET - Galones que le caben al tanque del vehículo en uso y lo más que se le ha echado de una vez
export async function GET() {
  try {
    const authResult = await validateSession()
    if (!authResult.success) return authResult.response
    return NextResponse.json({ success: true, data: await tankInfo(authResult.user.id) })
  } catch (error) {
    console.error('Error reading tank size:', error)
    return NextResponse.json({ success: false, error: 'No se pudo leer el tanque' }, { status: 500 })
  }
}

const ID = /^[a-z0-9]{10,40}$/i

// PUT - Cambiar los galones que le caben al tanque: { gallons: number | null, vehicleId? }
// (sin vehículo: el que está en uso; si no tiene ninguno, se registra uno con solo el tanque)
export async function PUT(request: NextRequest) {
  try {
    const authResult = await validateSession()
    if (!authResult.success) return authResult.response

    const body = await request.json().catch(() => null) as Record<string, unknown> | null
    const gallons = body?.gallons
    if (gallons !== null && (typeof gallons !== 'number' || !Number.isFinite(gallons) || gallons < FUEL_LIMITS.tankMin || gallons > FUEL_LIMITS.tankMax)) {
      return NextResponse.json({ success: false, error: `El tanque debe ser de ${FUEL_LIMITS.tankMin} a ${FUEL_LIMITS.tankMax} galones` }, { status: 400 })
    }
    const vehicleId = body?.vehicleId ?? null
    if (vehicleId !== null && (typeof vehicleId !== 'string' || !ID.test(vehicleId))) {
      return NextResponse.json({ success: false, error: 'Revisa el vehículo' }, { status: 400 })
    }
    const value = gallons === null ? null : Math.round(gallons * 10) / 10
    if (!await setTankCapacity(authResult.user.id, vehicleId, value)) {
      return NextResponse.json({ success: false, error: 'Vehículo no encontrado' }, { status: 404 })
    }
    return NextResponse.json({ success: true, data: await tankInfo(authResult.user.id) })
  } catch (error) {
    console.error('Error saving tank size:', error)
    return NextResponse.json({ success: false, error: 'No se pudo guardar el tanque' }, { status: 500 })
  }
}
