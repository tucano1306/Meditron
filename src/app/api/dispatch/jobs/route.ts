import { NextRequest, NextResponse } from 'next/server'
import { validateSession } from '@/lib/auth-utils'
import { withDispatchTables } from '@/lib/dispatch-schema'
import { dispatchStateFor, isMissingTable, listUpcoming } from '@/lib/dispatch-store'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// GET - Los trabajos que llegaron por correo y no han empezado, de una sola
// compañía (?mode=payment|hourly&companyId=…), y los que llegaron sin compañía.
// `enabled`: ya tiene su dirección de Meditron (si no, `suggested` dice si esta
// compañía es la que recibiría los trabajos)
export async function GET(request: NextRequest) {
  try {
    const authResult = await validateSession()
    if (!authResult.success) return authResult.response
    const params = request.nextUrl.searchParams
    const mode = params.get('mode')
    const companyId = params.get('companyId')
    if ((mode !== 'payment' && mode !== 'hourly') || !companyId || companyId.length > 40) {
      return NextResponse.json({ success: false, error: 'Datos inválidos' }, { status: 400 })
    }
    const userId = authResult.user.id
    // Sin la dirección de Meditron no llega nada: solo si es la compañía que los recibiría, la invitación
    const state = await withDispatchTables(() => dispatchStateFor(userId, mode, companyId))
    if (!state.enabled) return NextResponse.json({ success: true, data: { ...state, jobs: [], unassigned: [] } })
    return NextResponse.json({ success: true, data: { ...state, ...await listUpcoming(userId, mode, companyId) } })
  } catch (error) {
    // Sin las tablas (no se pudieron crear): no hay próximos
    if (isMissingTable(error)) return NextResponse.json({ success: true, data: { enabled: false, suggested: false, jobs: [], unassigned: [] } })
    console.error('Error loading upcoming jobs:', error)
    return NextResponse.json({ success: false, error: 'Error al cargar los trabajos próximos' }, { status: 500 })
  }
}
