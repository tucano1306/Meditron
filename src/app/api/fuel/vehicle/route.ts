import { NextRequest, NextResponse } from 'next/server'
import { validateSession } from '@/lib/auth-utils'
import { setVehicleSource } from '@/lib/fuel-tank-store'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const ID = /^[a-z0-9]{10,40}$/i

// PUT - Si los trabajos de una compañía se hacen con tu vehículo (cuentan en la
// gasolina por trabajo): { kind: 'payment' | 'hourly', id, usesVehicle }
export async function PUT(request: NextRequest) {
  try {
    const authResult = await validateSession()
    if (!authResult.success) return authResult.response

    const body = await request.json().catch(() => null) as Record<string, unknown> | null
    const kind = body?.kind
    const id = body?.id
    const usesVehicle = body?.usesVehicle
    if ((kind !== 'payment' && kind !== 'hourly') || typeof id !== 'string' || !ID.test(id) || typeof usesVehicle !== 'boolean') {
      return NextResponse.json({ success: false, error: 'Datos inválidos' }, { status: 400 })
    }
    const saved = await setVehicleSource(authResult.user.id, kind, id, usesVehicle)
    if (!saved) return NextResponse.json({ success: false, error: 'Compañía no encontrada' }, { status: 404 })
    return NextResponse.json({ success: true })
  } catch (error) {
    console.error('Error saving vehicle company:', error)
    return NextResponse.json({ success: false, error: 'No se pudo guardar' }, { status: 500 })
  }
}
