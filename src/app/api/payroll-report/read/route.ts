import { NextRequest, NextResponse } from 'next/server'
import { validateSession } from '@/lib/auth-utils'
import { formOf, imagesFromForm } from '@/lib/image-upload'
import { readPayrollSheet } from '@/lib/payroll-reader'
import { visionError, visionFailure, visionGate } from '@/lib/vision-route'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 60

/** Un reporte trae muchas hojas y cada una es una lectura */
const MAX_PER_HOUR = 80

// POST - Lee con IA una hoja del reporte de pago (formulario con `image`).
// No guarda nada: la app junta las hojas y busca los trabajos.
export async function POST(request: NextRequest) {
  try {
    const authResult = await validateSession()
    if (!authResult.success) return authResult.response

    const form = await formOf(request)
    if (!form) return visionError(400, 'No llegó la hoja')
    const images = await imagesFromForm(form, 'image', 1)
    if (!images.ok) return visionError(images.status, images.error)

    const blocked = await visionGate(`payroll-read:${authResult.user.id}`, MAX_PER_HOUR)
    if (blocked) return blocked

    const result = await readPayrollSheet(images.value[0])
    if (!result.ok) {
      return visionFailure(result.reason === 'not_payroll' ? 'not_expected' : result.reason, 'No se ve un reporte de pago con números de trabajo (Conf#) en esta foto.')
    }
    return NextResponse.json({ success: true, data: result.sheet })
  } catch (error) {
    console.error('Error reading payroll sheet:', error)
    return visionError(500, 'No se pudo leer la hoja. Intenta otra vez.')
  }
}
