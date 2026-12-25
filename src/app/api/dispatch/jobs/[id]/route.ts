import { NextRequest, NextResponse } from 'next/server'
import { validateSession } from '@/lib/auth-utils'
import { clientNow } from '@/lib/utils'
import { assignUpcoming, setDismissed, startUpcoming } from '@/lib/dispatch-store'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

type Context = { params: Promise<{ id: string }> }

// POST - Un trabajo próximo: { action: 'start' } (Comenzar: nace el trabajo de
// la app, empezando ahora), 'dismiss' (Descartar), 'restore' (deshacer el
// descarte) o 'assign' con { mode, companyId } (de qué compañía es)
export async function POST(request: NextRequest, context: Context) {
  try {
    const authResult = await validateSession()
    if (!authResult.success) return authResult.response
    const userId = authResult.user.id
    const { id } = await context.params
    if (!id || id.length > 40) return NextResponse.json({ success: false, error: 'Trabajo no encontrado' }, { status: 404 })
    const body = await request.json().catch(() => null) as Record<string, unknown> | null
    if (!body || typeof body !== 'object' || Array.isArray(body)) return NextResponse.json({ success: false, error: 'Datos inválidos' }, { status: 400 })

    if (body.action === 'start') {
      const started = await startUpcoming(userId, id, clientNow(body.clientTime))
      if (!started.ok) return NextResponse.json({ success: false, error: started.error }, { status: started.status ?? 400 })
      return NextResponse.json({ success: true, data: started.value })
    }
    if (body.action === 'dismiss' || body.action === 'restore') {
      const changed = await setDismissed(userId, id, body.action === 'dismiss')
      if (!changed) return NextResponse.json({ success: false, error: 'Ese trabajo ya no está' }, { status: 404 })
      return NextResponse.json({ success: true, data: { id } })
    }
    if (body.action === 'assign') {
      const assigned = await assignUpcoming(userId, id, body.mode, body.companyId)
      if (!assigned.ok) return NextResponse.json({ success: false, error: assigned.error }, { status: assigned.status ?? 400 })
      return NextResponse.json({ success: true, data: assigned.value })
    }
    return NextResponse.json({ success: false, error: 'Datos inválidos' }, { status: 400 })
  } catch (error) {
    console.error('Error updating upcoming job:', error)
    return NextResponse.json({ success: false, error: 'Error al guardar' }, { status: 500 })
  }
}
