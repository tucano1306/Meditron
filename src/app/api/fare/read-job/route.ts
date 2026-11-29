import { NextRequest, NextResponse } from 'next/server'
import { validateSession } from '@/lib/auth-utils'
import { formOf, imagesFromForm } from '@/lib/image-upload'
import { readJobScreenshots } from '@/lib/fare-reader'
import { fareCompanyOf, findFareMatch } from '@/lib/fare-jobs'
import { FARE_LIMITS } from '@/lib/fare-share'
import { visionError, visionFailure, visionGate } from '@/lib/vision-route'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 60

const MAX_PER_HOUR = 40

// POST - Lee la captura (o capturas) de un trabajo de una compañía de % y busca
// si ya lo tienes. Formulario con `companyId` e `images`. No guarda nada.
export async function POST(request: NextRequest) {
  try {
    const authResult = await validateSession()
    if (!authResult.success) return authResult.response
    const userId = authResult.user.id

    const form = await formOf(request)
    if (!form) return visionError(400, 'No llegó la captura')
    const company = await fareCompanyOf(userId, form.get('companyId'))
    if (!company) return visionError(404, 'Elige una compañía que paga un % de cada viaje')
    const images = await imagesFromForm(form, 'images', FARE_LIMITS.images)
    if (!images.ok) return visionError(images.status, images.error)

    const blocked = await visionGate(`fare-read:${userId}`, MAX_PER_HOUR)
    if (blocked) return blocked

    const result = await readJobScreenshots(images.value)
    if (!result.ok) {
      return visionFailure(result.reason === 'not_job' ? 'not_expected' : result.reason, 'No se ve un trabajo en esta captura. Usa la pantalla con el número, la hora y la tarifa del viaje.')
    }
    const { reading } = result
    const match = await findFareMatch(userId, company.row.id, reading.jobNumber, reading.date, reading.start)
    return NextResponse.json({ success: true, data: { reading, match } })
  } catch (error) {
    console.error('Error reading job screenshot:', error)
    return visionError(500, 'No se pudo leer la captura. Intenta otra vez o escribe los datos a mano.')
  }
}
