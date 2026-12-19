import { NextRequest, NextResponse } from 'next/server'
import { validateSession } from '@/lib/auth-utils'
import { matchReport } from '@/lib/payroll-match'
import { parseReportTrip, REPORT_LIMITS, type ReportTrip } from '@/lib/payroll-report'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const bad = (error: string, status = 400) => NextResponse.json({ success: false, error }, { status })

// POST - Busca los viajes leídos del reporte ({ trips, companyId? }) entre los
// trabajos del usuario, en Por Hora y en Por Pago, por su número. No guarda nada.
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
    return NextResponse.json({ success: true, data: await matchReport(authResult.user.id, trips, companyId) })
  } catch (error) {
    console.error('Error matching payroll report:', error)
    return bad('No se pudieron buscar los trabajos. Intenta otra vez.', 500)
  }
}
