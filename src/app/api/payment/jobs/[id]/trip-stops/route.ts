import { NextRequest, NextResponse } from 'next/server'
import { validateSession } from '@/lib/auth-utils'
import { tripStopsOf } from '@/lib/trip-stops-store'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

type Context = { params: Promise<{ id: string }> }

// GET - Las paradas extra (ST) y esperas (WT) de un trabajo Por Pago que vino
// de un correo de trabajo: las de la hoja del viaje, en orden
export async function GET(_request: NextRequest, context: Context) {
  try {
    const authResult = await validateSession()
    if (!authResult.success) return authResult.response
    const { id } = await context.params
    if (!id || id.length > 64) return NextResponse.json({ success: false, error: 'Trabajo no encontrado' }, { status: 404 })
    const stops = await tripStopsOf(authResult.user.id, 'payment', id)
    return NextResponse.json({ success: true, data: { stops } })
  } catch (error) {
    console.error('Error loading payment trip stops:', error)
    return NextResponse.json({ success: false, error: 'Error al cargar las paradas' }, { status: 500 })
  }
}
