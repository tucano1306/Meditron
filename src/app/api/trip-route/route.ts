import { NextRequest, NextResponse } from 'next/server'
import { validateSession } from '@/lib/auth-utils'
import { countHits, recordHit } from '@/lib/rate-limit'
import { TRIP_PLACE_MAX } from '@/lib/input'
import { calculateTripRoute } from '@/lib/trip-route'
import { MAX_ROUTE_STOPS } from '@/lib/route-stops'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
// Las búsquedas de dirección (A, B y las paradas, a la vez; cada una puede
// probar varias formas) y la ruta
export const maxDuration = 45

/** Cálculos por usuario en una hora: los servicios de mapas son gratuitos */
const MAX_PER_HOUR = 40

const ERRORS = {
  from_not_found: { status: 404, error: 'No encontramos la recogida (A). Revisa que el número, la calle y la ciudad estén bien escritos.' },
  to_not_found: { status: 404, error: 'No encontramos el destino (B). Revisa que el número, la calle y la ciudad estén bien escritos.' },
  stop_not_found: { status: 404, error: 'No encontramos una de las paradas extra. Revisa la dirección en la hoja del viaje o escribe las millas a mano.' },
  no_route: { status: 422, error: 'No hay ruta en carro entre esos dos puntos. Revisa las direcciones.' },
  too_far: { status: 422, error: 'La ruta salió demasiado larga. Revisa que las direcciones sean las correctas.' },
  unavailable: { status: 502, error: 'El servicio de mapas no respondió. Intenta otra vez o escribe las millas a mano.' },
} as const

function place(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const text = value.trim()
  return text.length >= 3 && text.length <= TRIP_PLACE_MAX ? text : null
}

/** Las paradas extra por donde pasa la ruta, en orden ([] si no trae; null si vienen mal) */
function stopsOf(value: unknown): string[] | null {
  if (value === undefined || value === null) return []
  if (!Array.isArray(value) || value.length > MAX_ROUTE_STOPS) return null
  const stops = value.map(place)
  return stops.every((stop): stop is string => stop !== null) ? stops : null
}

// POST - Millas y tiempo de A a B, pasando por las paradas en orden si las
// trae (ruta en carro más rápida, sin tráfico): { from, to, stops? }
export async function POST(request: NextRequest) {
  try {
    const auth = await validateSession()
    if (!auth.success) return auth.response

    const body = await request.json().catch(() => null) as Record<string, unknown> | null
    const from = place(body?.from)
    const to = place(body?.to)
    if (!from || !to) {
      return NextResponse.json({ success: false, error: 'Escribe la recogida (A) y el destino (B)' }, { status: 400 })
    }
    const stops = stopsOf(body?.stops)
    if (!stops) {
      return NextResponse.json({ success: false, error: 'Las paradas del viaje no se entienden' }, { status: 400 })
    }

    const key = `trip-route:${auth.user.id}`
    if (await countHits(key, 3600 * 1000) >= MAX_PER_HOUR) {
      return NextResponse.json({ success: false, error: 'Demasiados cálculos seguidos. Prueba en un rato o escribe las millas a mano.' }, { status: 429 })
    }
    await recordHit(key)

    const result = await calculateTripRoute(from, to, stops)
    if (!result.ok) {
      const { status, error } = ERRORS[result.reason]
      return NextResponse.json({ success: false, error }, { status })
    }
    return NextResponse.json({ success: true, data: result.route })
  } catch (error) {
    console.error('Error in trip route:', error)
    return NextResponse.json({ success: false, error: ERRORS.unavailable.error }, { status: 502 })
  }
}
