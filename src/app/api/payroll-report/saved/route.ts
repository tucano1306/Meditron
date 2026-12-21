import { NextRequest, NextResponse } from 'next/server'
import { validateSession } from '@/lib/auth-utils'
import { savedReviewOf } from '@/lib/reviewed-store'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const bad = (error: string, status = 400) => NextResponse.json({ success: false, error }, { status })

// GET - La revisión guardada de un trabajo ya cotejado con el reporte de pago
// (?jobId=): lo que dice su hoja frente a lo tuyo. No guarda nada.
export async function GET(request: NextRequest) {
  try {
    const authResult = await validateSession()
    if (!authResult.success) return authResult.response
    const jobId = new URL(request.url).searchParams.get('jobId')
    if (!jobId || jobId.length > 64) return bad('Falta el trabajo')
    const review = await savedReviewOf(authResult.user.id, jobId)
    return review ? NextResponse.json({ success: true, data: review }) : bad('Este trabajo no tiene una revisión guardada', 404)
  } catch (error) {
    console.error('Error getting saved review:', error)
    return bad('Error al cargar la revisión', 500)
  }
}
