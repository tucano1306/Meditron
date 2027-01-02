import { NextRequest, NextResponse } from 'next/server'
import { validateSession } from '@/lib/auth-utils'
import { withDispatchTables } from '@/lib/dispatch-schema'
import { dispatchStateFor, hasRunningShift, isMissingTable, listUpcoming } from '@/lib/dispatch-store'
import { downConnections } from '@/lib/mail-connection-store'
import type { MailProvider } from '@/lib/mail-connect-shared'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// GET - Los trabajos que llegaron por correo y no han empezado, de una sola
// compañía (?mode=payment|hourly&companyId=…), y los que llegaron sin compañía.
// `enabled`: ya tiene su dirección de Meditron (si no, `suggested` dice si esta
// compañía es la que recibiría los trabajos). `autoStartSince`: desde cuándo
// empiezan solos a su hora (null: no); en Por Hora, `shiftRunning` dice si hay
// un turno en curso (entonces el próximo no empieza solo)
// `mailDown`: los correos conectados que Meditron ya no puede leer (solo en una
// compañía que recibe trabajos por correo), para volver a conectarlos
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
    if (!state.enabled) return NextResponse.json({ success: true, data: { ...state, jobs: [], unassigned: [], shiftRunning: false, mailDown: [] } })
    const [{ canTake, ...list }, shiftRunning, down] = await Promise.all([
      listUpcoming(userId, mode, companyId),
      mode === 'hourly' && state.autoStartSince ? hasRunningShift(userId) : Promise.resolve(false),
      // Si esto falla, los próximos salen igual
      downConnections(userId).catch((): MailProvider[] => []),
    ])
    return NextResponse.json({ success: true, data: { ...state, ...list, shiftRunning, mailDown: canTake ? down : [] } })
  } catch (error) {
    // Sin las tablas (no se pudieron crear): no hay próximos
    if (isMissingTable(error)) return NextResponse.json({ success: true, data: { enabled: false, suggested: false, autoStartSince: null, jobs: [], unassigned: [], shiftRunning: false, mailDown: [] } })
    console.error('Error loading upcoming jobs:', error)
    return NextResponse.json({ success: false, error: 'Error al cargar los trabajos próximos' }, { status: 500 })
  }
}
