import { NextResponse } from 'next/server'
import { validateSession } from '@/lib/auth-utils'
import { syncDispatchMailbox, type SyncResult } from '@/lib/dispatch-sync'
import { syncMailConnections } from '@/lib/mail-connection-sync'
import { autoStartDue } from '@/lib/dispatch-autostart'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 60

function mailOf(result: SyncResult, userId: string) {
  if (!result.ran) return { ran: false, reason: result.reason, saved: 0 }
  if (!result.ok) return { ran: true, error: result.error, saved: 0 }
  return { ran: true, saved: result.savedFor[userId] ?? 0 }
}

// POST - Lee el buzón de Meditron (si nadie lo leyó en el último minuto) y tu
// correo conectado (Hotmail o Gmail), y dice cuántos trabajos tuyos llegaron o
// cambiaron (`saved`). Después comienza tus próximos a los que ya les llegó su
// hora, si lo pediste («Comenzar solos a su hora»): `started` dice cuáles, para
// que la pantalla los muestre en curso, y `failed` los que no pudieron y por qué
export async function POST() {
  try {
    const authResult = await validateSession()
    if (!authResult.success) return authResult.response
    const userId = authResult.user.id
    // Si el buzón falla, igual se comienzan los que ya les tocó
    const [result, connected] = await Promise.all([
      syncDispatchMailbox().catch((error: unknown) => {
        console.error('Error syncing dispatch mailbox:', error)
        return null
      }),
      syncMailConnections({ userId }).catch((error: unknown) => {
        console.error('Error syncing connected mail:', error instanceof Error ? error.name : 'unknown')
        return null
      }),
    ])
    const mail = result ? mailOf(result, userId) : { ran: true, error: 'Error al leer los correos', saved: 0 }
    // Después del buzón: un cancelado que acaba de llegar ya no empieza
    const auto = await autoStartDue({ userId }).catch((error: unknown) => {
      console.error('Error auto-starting upcoming jobs:', error)
      return { started: [], failed: [] }
    })
    return NextResponse.json({
      success: true,
      data: {
        ...mail,
        saved: mail.saved + (connected?.savedFor[userId] ?? 0),
        started: auto.started.map(item => ({ upcomingId: item.upcomingId, jobNumber: item.jobNumber, started: item.started })),
        failed: auto.failed.map(item => ({ upcomingId: item.upcomingId, error: item.error })),
      },
    })
  } catch (error) {
    console.error('Error syncing dispatch mailbox:', error)
    return NextResponse.json({ success: false, error: 'Error al leer los correos' }, { status: 500 })
  }
}
