import { NextResponse } from 'next/server'
import { validateSession } from '@/lib/auth-utils'
import { syncDispatchMailbox } from '@/lib/dispatch-sync'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 60

// POST - Lee el buzón de Meditron (si nadie lo leyó en el último minuto) y
// dice cuántos trabajos tuyos llegaron o cambiaron
export async function POST() {
  try {
    const authResult = await validateSession()
    if (!authResult.success) return authResult.response
    const result = await syncDispatchMailbox()
    if (!result.ran) return NextResponse.json({ success: true, data: { ran: false, reason: result.reason, saved: 0 } })
    if (!result.ok) return NextResponse.json({ success: true, data: { ran: true, error: result.error, saved: 0 } })
    return NextResponse.json({ success: true, data: { ran: true, saved: result.savedFor[authResult.user.id] ?? 0 } })
  } catch (error) {
    console.error('Error syncing dispatch mailbox:', error)
    return NextResponse.json({ success: false, error: 'Error al leer los correos' }, { status: 500 })
  }
}
