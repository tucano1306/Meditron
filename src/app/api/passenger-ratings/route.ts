import { NextRequest, NextResponse } from 'next/server'
import { validateSession } from '@/lib/auth-utils'
import { isMissingTable } from '@/lib/dispatch-schema'
import { isRatingEntryKind, isRatingLevel } from '@/lib/passenger-rating'
import { driverNameOf, MAX_LOOKUP, passengerRatings, rateJob, suggestedDriverName, unrateJob, type LookupKind } from '@/lib/passenger-rating-store'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const KINDS: readonly LookupKind[] = ['payment', 'hourly', 'upcoming']

/** "a,b,c" → ids (hasta MAX_LOOKUP, sin vacíos ni muy largos) */
function idsOf(value: string | null): string[] {
  if (!value) return []
  return value.split(',').map(id => id.trim()).filter(id => id.length > 0 && id.length <= 64).slice(0, MAX_LOOKUP)
}

// GET - El rating del pasajero de tus trabajos y próximos:
// ?payment=id,id&hourly=id&upcoming=id. Lo de cada uno sale de tus trabajos: el
// teléfono no manda nombres. También dice con qué nombre te ven (driverName).
export async function GET(request: NextRequest) {
  try {
    const authResult = await validateSession()
    if (!authResult.success) return authResult.response
    const userId = authResult.user.id
    const params = request.nextUrl.searchParams
    const data: Record<string, unknown> = {}
    for (const kind of KINDS) data[kind] = await passengerRatings(userId, kind, idsOf(params.get(kind)))
    data.driverName = await driverNameOf(userId)
    return NextResponse.json({ success: true, data })
  } catch (error) {
    if (isMissingTable(error)) return NextResponse.json({ success: true, data: { payment: {}, hourly: {}, upcoming: {}, driverName: null } })
    console.error('Error loading passenger ratings:', error)
    return NextResponse.json({ success: false, error: 'Error al cargar el rating del pasajero' }, { status: 500 })
  }
}

// PUT - Calificar al pasajero de un trabajo tuyo terminado:
// { kind: 'payment' | 'hourly', id, level: 1-4, driverName? }. La primera vez va
// tu nombre; sin él, contesta needName (con el de tu cuenta para proponer).
export async function PUT(request: NextRequest) {
  try {
    const authResult = await validateSession()
    if (!authResult.success) return authResult.response
    const userId = authResult.user.id
    const body = await request.json().catch(() => null) as Record<string, unknown> | null
    if (!body || typeof body !== 'object' || Array.isArray(body)) return NextResponse.json({ success: false, error: 'Datos inválidos' }, { status: 400 })
    const { kind, id, level } = body
    if (!isRatingEntryKind(kind) || typeof id !== 'string' || id.length === 0 || id.length > 64) {
      return NextResponse.json({ success: false, error: 'Trabajo no encontrado' }, { status: 404 })
    }
    if (!isRatingLevel(level)) return NextResponse.json({ success: false, error: 'Elige Muy bueno, Bueno, Regular o Malo' }, { status: 400 })
    const rated = await rateJob(userId, kind, id, level, body.driverName)
    if (!rated.ok) {
      if (rated.needName) {
        return NextResponse.json({ success: false, error: rated.error, needName: true, suggestion: await suggestedDriverName(userId) }, { status: 409 })
      }
      return NextResponse.json({ success: false, error: rated.error }, { status: rated.status ?? 400 })
    }
    return NextResponse.json({ success: true, data: rated.value })
  } catch (error) {
    console.error('Error saving passenger rating:', error)
    return NextResponse.json({ success: false, error: 'Error al guardar el rating' }, { status: 500 })
  }
}

// DELETE - Quitar tu rating de un trabajo: ?kind=payment|hourly&id=…
export async function DELETE(request: NextRequest) {
  try {
    const authResult = await validateSession()
    if (!authResult.success) return authResult.response
    const params = request.nextUrl.searchParams
    const kind = params.get('kind')
    const id = params.get('id') ?? ''
    if (!isRatingEntryKind(kind) || id.length === 0 || id.length > 64) {
      return NextResponse.json({ success: false, error: 'Trabajo no encontrado' }, { status: 404 })
    }
    const removed = await unrateJob(authResult.user.id, kind, id)
    if (!removed.ok) return NextResponse.json({ success: false, error: removed.error }, { status: removed.status ?? 400 })
    return NextResponse.json({ success: true, data: { view: removed.value } })
  } catch (error) {
    console.error('Error removing passenger rating:', error)
    return NextResponse.json({ success: false, error: 'Error al quitar el rating' }, { status: 500 })
  }
}
