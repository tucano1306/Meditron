import { NextRequest, NextResponse } from 'next/server'
import { validateSession } from '@/lib/auth-utils'
import { formOf, imagesFromForm } from '@/lib/image-upload'
import { readTripMeter } from '@/lib/trip-meter-reader'
import { visionError, visionFailure, visionGate } from '@/lib/vision-route'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 60

const MAX_PER_HOUR = 40

// POST - Lee la foto del Trip del tablero (campo `photo`): distancia y promedio.
// No guarda nada (ni la foto): el usuario revisa los números y luego los guarda.
export async function POST(request: NextRequest) {
  try {
    const authResult = await validateSession()
    if (!authResult.success) return authResult.response
    const userId = authResult.user.id

    const form = await formOf(request)
    if (!form) return visionError(400, 'No llegó la foto del tablero')
    const images = await imagesFromForm(form, 'photo', 1)
    if (!images.ok) return visionError(images.status, images.error)

    const blocked = await visionGate(`meter-read:${userId}`, MAX_PER_HOUR)
    if (blocked) return blocked

    const result = await readTripMeter(images.value[0])
    if (!result.ok) {
      return visionFailure(result.reason === 'not_trip' ? 'not_expected' : result.reason, 'No se ve el Trip del tablero en esta foto. Prueba con otra o escribe los números a mano.')
    }
    return NextResponse.json({ success: true, data: result.reading })
  } catch (error) {
    console.error('Error reading trip meter:', error)
    return visionError(500, 'No se pudo leer el tablero. Intenta otra vez o escribe los números a mano.')
  }
}
