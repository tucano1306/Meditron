import { NextRequest, NextResponse } from 'next/server'
import { validateSession } from '@/lib/auth-utils'
import { matchReport } from '@/lib/payroll-match'
import { parseReportTrip, REPORT_LIMITS, type ReportTrip } from '@/lib/payroll-report'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const bad = (error: string, status = 400) => NextResponse.json({ success: false, error }, { status })
// Una versión de antes de la app no decía de qué compañía es el reporte
const NO_COMPANY = 'Para leer el reporte, cierra y abre la app otra vez y ábrelo desde su compañía'

// POST - Busca los viajes leídos del reporte ({ trips, companyId }) entre los
// trabajos de esa compañía (la del reporte), en Por Hora y en Por Pago, por su
// número. Los que están en otra compañía salen como de ella. No guarda nada.
export async function POST(request: NextRequest) {
  try {
    const authResult = await validateSession()
    if (!authResult.success) return authResult.response

    const body = await request.json().catch(() => null) as Record<string, unknown> | null
    if (!body || !Array.isArray(body.trips) || body.trips.length === 0) return bad('No hay trabajos que buscar')
    if (body.trips.length > REPORT_LIMITS.trips) return bad(`Coteja hasta ${REPORT_LIMITS.trips} trabajos a la vez`)
    const trips: ReportTrip[] = []
    for (const raw of body.trips) {
      const parsed = parseReportTrip(raw)
      if (!parsed.ok) return bad(parsed.error)
      trips.push(parsed.value)
    }
    const companyId = typeof body.companyId === 'string' && body.companyId.length <= 40 ? body.companyId : null
    if (!companyId) return bad(NO_COMPANY)
    const result = await matchReport(authResult.user.id, trips, companyId)
    if (!result) return bad('Esa compañía ya no existe', 404)
    return NextResponse.json({ success: true, data: result })
  } catch (error) {
    console.error('Error matching payroll report:', error)
    return bad('No se pudieron buscar los trabajos. Intenta otra vez.', 500)
  }
}
