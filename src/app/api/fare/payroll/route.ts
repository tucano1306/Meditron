import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { validateSession } from '@/lib/auth-utils'
import { applyPayroll, canHaveDriver, fareCompanyOf, type PayrollItemInput } from '@/lib/fare-jobs'
import { parsePaidLines } from '@/lib/fare-store'
import { cleanJobNumber, FARE_LIMITS, fareSettingsProblem, isPayrollTarget, learnPlan, type FareSettings } from '@/lib/fare-share'
import { isDateKey, TRIP_PLACE_MAX } from '@/lib/input'
import { parseProofIds, PROOF_GONE, PROOF_NEEDS_UPDATE, REPORT_NEEDS_PHOTOS, usableProofs } from '@/lib/pay-proof'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 60

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/

type Result<T> = { ok: true; value: T } | { ok: false; error: string }

function place(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.replaceAll(/\s+/g, ' ').trim().slice(0, TRIP_PLACE_MAX) : null
}

function parseItem(raw: unknown): Result<PayrollItemInput> {
  const item = raw as Record<string, unknown> | null
  const conf = cleanJobNumber(item?.conf)
  if (!conf) return { ok: false, error: 'Falta el número de un trabajo' }
  const lines = parsePaidLines(item?.lines)
  if (!lines.ok) return { ok: false, error: `#${conf}: ${lines.error}` }
  const duration = typeof item?.durationHours === 'number' && Number.isFinite(item.durationHours) && item.durationHours > 0 && item.durationHours <= 24
    ? item.durationHours
    : null
  return {
    ok: true,
    value: {
      conf,
      jobId: typeof item?.jobId === 'string' && item.jobId.length <= 40 ? item.jobId : null,
      date: isDateKey(item?.date) ? item.date as string : null,
      time: typeof item?.time === 'string' && TIME.test(item.time) ? item.time : null,
      durationHours: duration,
      pickup: place(item?.pickup),
      dropoff: place(item?.dropoff),
      lines: lines.value,
    },
  }
}

// POST - Aplica el reporte de pago revisado: guarda lo pagado en cada trabajo
// (te pagaron: queda cobrado; o lo que la compañía calculó para tu chofer). Con
// `learnPlan` también guarda los porcentajes del reporte. Te pagaron: solo con
// las fotos del reporte (`proofIds`, guardadas al leerlo o al tomarlas para
// escribirlo a mano). Sin ellas no queda nada cobrado.
export async function POST(request: NextRequest) {
  try {
    const authResult = await validateSession()
    if (!authResult.success) return authResult.response
    const userId = authResult.user.id

    const body = await request.json().catch(() => null) as Record<string, unknown> | null
    if (!body || typeof body !== 'object' || Array.isArray(body)) return NextResponse.json({ success: false, error: 'Datos inválidos' }, { status: 400 })
    const company = await fareCompanyOf(userId, body.companyId)
    if (!company) return NextResponse.json({ success: false, error: 'Elige una compañía que paga un % de cada viaje' }, { status: 404 })
    const target = body.target ?? 'me'
    if (!isPayrollTarget(target)) return NextResponse.json({ success: false, error: 'Elige de quién es el reporte' }, { status: 400 })
    if (target === 'driver' && !canHaveDriver(company.settings)) return NextResponse.json({ success: false, error: 'Esta compañía no tiene chofer tuyo' }, { status: 400 })

    if (!Array.isArray(body.items) || body.items.length === 0) return NextResponse.json({ success: false, error: 'Elige al menos un trabajo' }, { status: 400 })
    if (body.items.length > FARE_LIMITS.payrollItems) {
      return NextResponse.json({ success: false, error: `Aplica hasta ${FARE_LIMITS.payrollItems} trabajos a la vez` }, { status: 400 })
    }
    const items: PayrollItemInput[] = []
    const seen = new Set<string>()
    for (const raw of body.items) {
      const parsed = parseItem(raw)
      if (!parsed.ok) return NextResponse.json({ success: false, error: parsed.error }, { status: 400 })
      if (seen.has(parsed.value.conf)) continue
      seen.add(parsed.value.conf)
      items.push(parsed.value)
    }

    let learned: FareSettings | null = null
    if (body.learnPlan === true) {
      const key = target === 'me' ? 'plan' : 'driverPlan'
      const next = learnPlan(company.settings[key], items.map(item => item.lines))
      const candidate: FareSettings = { ...company.settings, [key]: next.plan }
      // Si los del reporte no cuadran con los otros (p. ej. el chofer con más % del Flat Rate que tú), no se aprenden
      if (next.changes.length > 0 && !fareSettingsProblem(candidate)) learned = candidate
    }

    // Regla de seguridad: lo que te pagaron queda cobrado solo con la foto del reporte
    let proofs = null
    if (target === 'me') {
      const proofIds = parseProofIds(body.proofIds)
      if (proofIds === null) return NextResponse.json({ success: false, error: 'Revisa las fotos del reporte' }, { status: 400 })
      if (body.proofIds === undefined) return NextResponse.json({ success: false, error: PROOF_NEEDS_UPDATE }, { status: 400 })
      if (proofIds.length === 0) return NextResponse.json({ success: false, error: REPORT_NEEDS_PHOTOS }, { status: 400 })
      proofs = await usableProofs(prisma, userId, proofIds, 'report', new Set([company.row.id]))
      if (!proofs) return NextResponse.json({ success: false, error: PROOF_GONE }, { status: 400 })
    }

    const outcomes = await applyPayroll(userId, company, target, items, learned, proofs)
    return NextResponse.json({ success: true, data: { outcomes, planUpdated: learned !== null } })
  } catch (error) {
    console.error('Error applying payroll:', error)
    return NextResponse.json({ success: false, error: 'Error al guardar el pago' }, { status: 500 })
  }
}
