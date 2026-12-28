import { NextRequest, NextResponse } from 'next/server'
import { validateSession } from '@/lib/auth-utils'
import type { HistoryTarget } from '@/lib/client-history'
import { clientHistory } from '@/lib/client-history-store'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const ID = /^[A-Za-z0-9_-]{1,64}$/

// GET ?job=<id> o ?upcoming=<id> - Los viajes del cliente de ese trabajo o
// próximo en su misma compañía, ese también, con la propina de cada uno (las
// estrellas de su tarjeta, ver client-history-store)
export async function GET(request: NextRequest) {
  try {
    const authResult = await validateSession()
    if (!authResult.success) return authResult.response

    const params = new URL(request.url).searchParams
    const job = params.get('job')
    const upcoming = params.get('upcoming')
    const target: HistoryTarget | null = job ? { kind: 'job', id: job } : upcoming ? { kind: 'upcoming', id: upcoming } : null
    if (!target || !ID.test(target.id)) return NextResponse.json({ success: false, error: 'Falta el trabajo' }, { status: 400 })

    const history = await clientHistory(authResult.user.id, target)
    if (!history) return NextResponse.json({ success: false, error: 'Trabajo no encontrado' }, { status: 404 })
    return NextResponse.json({ success: true, data: history })
  } catch (error) {
    console.error('Error loading client history:', error)
    return NextResponse.json({ success: false, error: 'No se pudo cargar el historial' }, { status: 500 })
  }
}
