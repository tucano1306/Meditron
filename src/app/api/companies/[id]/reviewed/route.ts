import { NextRequest, NextResponse } from 'next/server'
import { validateSession } from '@/lib/auth-utils'
import { getUserCompany } from '@/lib/company-store'
import { findJobById, findJobsByNumber, MAX_COLLECT, reviewedPayOf, setCollected, SHEET_PHOTO_NEEDED, withoutSheetPhoto } from '@/lib/reviewed-store'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

type Context = { params: Promise<{ id: string }> }

const bad = (error: string, status = 400) => NextResponse.json({ success: false, error }, { status })

// GET - Lo que llevas para cobrar según el reporte: los trabajos ya revisados,
// lo que no cumple lo acordado y los que ya cobraste. Con ?job=260269: los
// trabajos terminados de la compañía con ese número, para pedir su revisión.
// Con ?jobId=: ese trabajo, para pedir su revisión desde el mismo trabajo
export async function GET(request: NextRequest, context: Context) {
  try {
    const authResult = await validateSession()
    if (!authResult.success) return authResult.response
    const { id } = await context.params
    const company = await getUserCompany(authResult.user.id, id)
    if (!company) return bad('Compañía no encontrada', 404)
    const { searchParams } = new URL(request.url)
    const jobId = searchParams.get('jobId')
    if (jobId !== null) {
      const found = jobId.length > 64 ? null : await findJobById(authResult.user.id, company, jobId)
      return found ? NextResponse.json({ success: true, data: found }) : bad('Este trabajo no está terminado o no es de esta compañía', 404)
    }
    const job = searchParams.get('job')
    if (job !== null) return NextResponse.json({ success: true, data: await findJobsByNumber(authResult.user.id, company, job.slice(0, 40)) })
    return NextResponse.json({ success: true, data: await reviewedPayOf(authResult.user.id, company) })
  } catch (error) {
    console.error('Error getting reviewed jobs:', error)
    return bad('Error al cargar los trabajos revisados', 500)
  }
}

// PATCH - Marca trabajos revisados como cobrados, o los devuelve a "por cobrar".
// Body: { jobIds, collected }
export async function PATCH(request: NextRequest, context: Context) {
  try {
    const authResult = await validateSession()
    if (!authResult.success) return authResult.response
    const userId = authResult.user.id
    const { id } = await context.params
    const company = await getUserCompany(userId, id)
    if (!company) return bad('Compañía no encontrada', 404)

    const body = await request.json().catch(() => null) as Record<string, unknown> | null
    const jobIds = body?.jobIds
    if (!Array.isArray(jobIds) || jobIds.length === 0 || jobIds.length > MAX_COLLECT || jobIds.some(jobId => typeof jobId !== 'string' || jobId.length > 64)) {
      return bad('Elige los trabajos')
    }
    if (typeof body?.collected !== 'boolean') return bad('Solicitud inválida')
    // Sin la foto de la hoja del reporte no se cobra (tampoco desde una versión de antes de la app)
    if (body.collected && await withoutSheetPhoto(userId, company.id, jobIds as string[]) > 0) return bad(SHEET_PHOTO_NEEDED)
    const changed = await setCollected(userId, company.id, jobIds as string[], body.collected)
    if (changed === 0) return bad('Esos trabajos ya no están así. Ábrelo otra vez.', 409)
    return NextResponse.json({ success: true, data: await reviewedPayOf(userId, company) })
  } catch (error) {
    console.error('Error marking jobs as collected:', error)
    return bad('Error al guardar', 500)
  }
}
