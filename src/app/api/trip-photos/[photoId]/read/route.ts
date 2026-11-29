import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { validateSession } from '@/lib/auth-utils'
import { countHits, recordHit } from '@/lib/rate-limit'
import { readTripScreenshot, tripReadingEnabled } from '@/lib/trip-screenshot'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 60

/** Lecturas por usuario en una hora (cada una cuesta) */
const MAX_PER_HOUR = 30

const ERRORS = {
  not_route: { status: 422, error: 'No se ve una ruta en esta captura. Usa la captura del GPS con la recogida, el destino y el tiempo.' },
  busy: { status: 429, error: 'El lector de capturas está ocupado. Intenta en un momento.' },
  unavailable: { status: 502, error: 'No se pudo leer la captura. Intenta otra vez o escribe los datos a mano.' },
} as const

type Context = { params: Promise<{ photoId: string }> }

// POST - Lee la captura del GPS y devuelve la ruta (recogida, destino, tiempo y millas)
export async function POST(_request: NextRequest, context: Context) {
  try {
    const authResult = await validateSession()
    if (!authResult.success) return authResult.response
    const userId = authResult.user.id
    if (!tripReadingEnabled()) {
      return NextResponse.json({ success: false, error: 'La lectura de capturas no está activada.' }, { status: 503 })
    }
    const { photoId } = await context.params

    const photo = await prisma.tripPhoto.findFirst({ where: { id: photoId, userId }, select: { data: true, mimeType: true } })
    if (!photo) return NextResponse.json({ success: false, error: 'Captura no encontrada' }, { status: 404 })

    const key = `trip-read:${userId}`
    if (await countHits(key, 3600 * 1000) >= MAX_PER_HOUR) {
      return NextResponse.json({ success: false, error: 'Leíste muchas capturas seguidas. Intenta en un rato o escribe los datos a mano.' }, { status: 429 })
    }
    await recordHit(key)

    const result = await readTripScreenshot(new Uint8Array(photo.data), photo.mimeType)
    if (!result.ok) {
      const { status, error } = ERRORS[result.reason]
      return NextResponse.json({ success: false, error }, { status })
    }
    return NextResponse.json({ success: true, data: result.reading })
  } catch (error) {
    console.error('Error reading trip photo:', error)
    return NextResponse.json({ success: false, error: ERRORS.unavailable.error }, { status: 500 })
  }
}
