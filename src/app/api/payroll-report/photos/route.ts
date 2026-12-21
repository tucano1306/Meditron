import { NextRequest, NextResponse } from 'next/server'
import { validateSession } from '@/lib/auth-utils'
import { formOf, imagesFromForm } from '@/lib/image-upload'
import { countHits, recordHit } from '@/lib/rate-limit'
import { lostReviews, MAX_JOBS_PER_SHEET, MAX_REPORT_UPLOADS_PER_HOUR, reportPhotoIds, saveReportPhoto } from '@/lib/report-photos'
import { REPORT_LIMITS } from '@/lib/payroll-report'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** Trabajos de los que se preguntan sus fotos de una vez */
const MAX_LISTED = 100

const bad = (error: string, status = 400) => NextResponse.json({ success: false, error }, { status })

/** "id1,id2" → los ids sin repetir; null si no es válido */
function jobIdsOf(value: unknown, max: number): string[] | null {
  if (typeof value !== 'string') return null
  const ids = [...new Set(value.split(',').map(id => id.trim()).filter(Boolean))]
  return ids.length > 0 && ids.length <= max && ids.every(id => id.length <= 64) ? ids : null
}

// GET - Qué fotos del reporte tiene cada trabajo (?jobIds=a,b), o los trabajos de
// una compañía con su hoja guardada y sin lo que pagaron, con sus hojas (?lostOf=compañía)
export async function GET(request: NextRequest) {
  try {
    const authResult = await validateSession()
    if (!authResult.success) return authResult.response
    const params = new URL(request.url).searchParams
    const lostOf = params.get('lostOf')
    if (lostOf !== null) {
      if (!lostOf || lostOf.length > 64) return bad('Falta la compañía')
      return NextResponse.json({ success: true, data: await lostReviews(authResult.user.id, lostOf, REPORT_LIMITS.sheets) })
    }
    const jobIds = jobIdsOf(params.get('jobIds'), MAX_LISTED)
    if (!jobIds) return bad('Falta el trabajo')
    return NextResponse.json({ success: true, data: await reportPhotoIds(authResult.user.id, jobIds) })
  } catch (error) {
    console.error('Error listing report photos:', error)
    return bad('Error al cargar las fotos del reporte', 500)
  }
}

// POST - Guarda la foto de una hoja con sus trabajos (formulario con `image` y `jobIds`)
export async function POST(request: NextRequest) {
  try {
    const authResult = await validateSession()
    if (!authResult.success) return authResult.response
    const userId = authResult.user.id

    const form = await formOf(request)
    const jobIds = jobIdsOf(form?.get('jobIds'), MAX_JOBS_PER_SHEET)
    if (!form || !jobIds) return bad('Falta el trabajo')
    const images = await imagesFromForm(form, 'image', 1)
    if (!images.ok) return bad(images.error, images.status)

    const limitKey = `report-photo:${userId}`
    if (await countHits(limitKey, 3600 * 1000) >= MAX_REPORT_UPLOADS_PER_HOUR) return bad('Subiste muchas fotos seguidas. Intenta más tarde.', 429)
    await recordHit(limitKey)

    const saved = await saveReportPhoto(userId, jobIds, images.value[0])
    return saved.ok ? NextResponse.json({ success: true, data: saved.photos }) : bad(saved.error, saved.status)
  } catch (error) {
    console.error('Error saving report photo:', error)
    return bad('No se pudo guardar la foto del reporte', 500)
  }
}
