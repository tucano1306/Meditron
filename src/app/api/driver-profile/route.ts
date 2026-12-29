import { NextRequest, NextResponse } from 'next/server'
import { validateSession } from '@/lib/auth-utils'
import { driverNameOf, setDriverName, suggestedDriverName } from '@/lib/passenger-rating-store'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// GET - El nombre con que los otros choferes ven tus ratings (null si aún no lo
// diste) y el de tu cuenta, para proponerlo
export async function GET() {
  try {
    const authResult = await validateSession()
    if (!authResult.success) return authResult.response
    const userId = authResult.user.id
    const [name, suggestion] = await Promise.all([driverNameOf(userId), suggestedDriverName(userId)])
    return NextResponse.json({ success: true, data: { name, suggestion } })
  } catch (error) {
    console.error('Error loading driver profile:', error)
    return NextResponse.json({ success: false, error: 'Error al cargar tu nombre' }, { status: 500 })
  }
}

// PUT - Cambiar ese nombre: { name }. Sale en todos tus ratings, también los de antes
export async function PUT(request: NextRequest) {
  try {
    const authResult = await validateSession()
    if (!authResult.success) return authResult.response
    const body = await request.json().catch(() => null) as Record<string, unknown> | null
    if (!body || typeof body !== 'object' || Array.isArray(body)) return NextResponse.json({ success: false, error: 'Datos inválidos' }, { status: 400 })
    const saved = await setDriverName(authResult.user.id, body.name)
    if (!saved.ok) return NextResponse.json({ success: false, error: saved.error }, { status: 400 })
    return NextResponse.json({ success: true, data: { name: saved.value } })
  } catch (error) {
    console.error('Error saving driver profile:', error)
    return NextResponse.json({ success: false, error: 'Error al guardar tu nombre' }, { status: 500 })
  }
}
