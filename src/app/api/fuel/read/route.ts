import { NextRequest, NextResponse } from 'next/server'
import { validateSession } from '@/lib/auth-utils'
import { formOf, imagesFromForm } from '@/lib/image-upload'
import { readFuelReceipt } from '@/lib/fuel-reader'
import { visionError, visionFailure, visionGate } from '@/lib/vision-route'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 60

const MAX_PER_HOUR = 40

// POST - Lee la foto del ticket de gasolina (campo `receipt`) y devuelve sus datos.
// No guarda nada: el usuario revisa y luego guarda.
export async function POST(request: NextRequest) {
  try {
    const authResult = await validateSession()
    if (!authResult.success) return authResult.response
    const userId = authResult.user.id

    const form = await formOf(request)
    if (!form) return visionError(400, 'No llegó la foto del ticket')
    const images = await imagesFromForm(form, 'receipt', 1)
    if (!images.ok) return visionError(images.status, images.error)

    const blocked = await visionGate(`fuel-read:${userId}`, MAX_PER_HOUR)
    if (blocked) return blocked

    const result = await readFuelReceipt(images.value[0])
    if (!result.ok) {
      return visionFailure(result.reason === 'not_receipt' ? 'not_expected' : result.reason, 'No se ve un ticket de gasolina en esta foto. Prueba con otra o escribe los datos a mano.')
    }
    return NextResponse.json({ success: true, data: result.reading })
  } catch (error) {
    console.error('Error reading fuel receipt:', error)
    return visionError(500, 'No se pudo leer el ticket. Intenta otra vez o escribe los datos a mano.')
  }
}
