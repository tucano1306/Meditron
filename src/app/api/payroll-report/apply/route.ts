import { NextRequest, NextResponse } from 'next/server'
import { validateSession } from '@/lib/auth-utils'
import { applyReport, type ApplyItem } from '@/lib/payroll-match'
import { parseReportTrip, REPORT_LIMITS } from '@/lib/payroll-report'
import { parseProofIds } from '@/lib/pay-proof'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 60

const bad = (error: string, status = 400) => NextResponse.json({ success: false, error }, { status })
const idOf = (value: unknown) => (typeof value === 'string' && value && value.length <= 40 ? value : null)

// POST - Guarda lo que pagaron en cada trabajo revisado del reporte:
// { companyId, items: [{ trip, mode, jobId | null, link, companyId, fill, sameTip, driveMoved }], learnPlanFor: [companyId] }.
// El `companyId` de arriba es la compañía del reporte: solo se guarda en sus trabajos.
// Sin jobId el trabajo se agrega en el `companyId` del viaje (de esa compañía).
// `sameTip`: su propina en cash es la del reporte.
// `driveMoved`: el driving time de su nota lo paga la hoja en otro trabajo de ese día.
// `proofIds`: las fotos de las hojas, guardadas al leerlas. Sin ellas lo de Por
// Pago no queda cobrado (una versión de antes de la app no las manda).
export async function POST(request: NextRequest) {
  try {
    const authResult = await validateSession()
    if (!authResult.success) return authResult.response

    const body = await request.json().catch(() => null) as Record<string, unknown> | null
    if (!body || !Array.isArray(body.items) || body.items.length === 0) return bad('Elige al menos un trabajo')
    // Una versión de antes de la app no decía de qué compañía es el reporte
    const reportCompany = idOf(body.companyId)
    if (!reportCompany) return bad('Para guardar el reporte, cierra y abre la app otra vez y vuelve a guardarlo')
    if (body.items.length > REPORT_LIMITS.trips) return bad(`Guarda hasta ${REPORT_LIMITS.trips} trabajos a la vez`)
    const items: ApplyItem[] = []
    const confs = new Set<string>()
    const jobIds = new Set<string>()
    for (const raw of body.items) {
      const item = raw as Record<string, unknown> | null
      const trip = parseReportTrip(item?.trip)
      if (!trip.ok) return bad(trip.error)
      const { conf } = trip.value
      if (trip.value.lines.length === 0) return bad(`#${conf}: falta lo que pagaron`)
      if (item?.mode !== 'hourly' && item?.mode !== 'payment') return bad(`#${conf}: elige Por Hora o Por Pago`)
      const jobId = idOf(item.jobId)
      if (confs.has(conf)) continue
      if (jobId && jobIds.has(jobId)) return bad(`#${conf}: ese trabajo ya lo elegiste para otro número`)
      confs.add(conf)
      if (jobId) jobIds.add(jobId)
      items.push({ trip: trip.value, mode: item.mode, jobId, link: item.link === true, companyId: idOf(item.companyId), fill: item.fill === true, sameTip: item.sameTip === true, driveMoved: item.driveMoved === true })
    }
    const learnFor = new Set(Array.isArray(body.learnPlanFor) ? body.learnPlanFor.map(idOf).filter((id): id is string => id !== null) : [])
    const proofIds = parseProofIds(body.proofIds)
    if (proofIds === null) return bad('Revisa las fotos del reporte')
    const outcomes = await applyReport(authResult.user.id, reportCompany, items, learnFor, body.proofIds === undefined ? undefined : proofIds)
    if (!outcomes) return bad('Esa compañía ya no existe', 404)
    return NextResponse.json({ success: true, data: { outcomes } })
  } catch (error) {
    console.error('Error applying payroll report:', error)
    return bad('Error al guardar lo que pagaron', 500)
  }
}
