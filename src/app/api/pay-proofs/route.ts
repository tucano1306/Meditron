import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { validateSession } from '@/lib/auth-utils'
import { formOf, imagesFromForm } from '@/lib/image-upload'
import { countHits, recordHit } from '@/lib/rate-limit'
import { paidProofsOf, proofsOfPayment, saveProof } from '@/lib/pay-proof'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** Fotos que se suben en una hora */
const MAX_PER_HOUR = 60
/** Trabajos de los que se preguntan sus fotos de una vez */
const MAX_LISTED = 200

const bad = (error: string, status = 400) => NextResponse.json({ success: false, error }, { status })

// GET - Las fotos que respaldan cada trabajo cobrado de Por Pago (?jobIds=a,b):
// { [trabajo]: [foto] }. Con ?weekPaymentId=: las del talonario de esa semana (Por Hora)
export async function GET(request: NextRequest) {
  try {
    const authResult = await validateSession()
    if (!authResult.success) return authResult.response
    const params = new URL(request.url).searchParams
    const week = params.get('weekPaymentId')
    if (week !== null) {
      if (!week || week.length > 64) return bad('Falta la semana')
      return NextResponse.json({ success: true, data: await proofsOfPayment(authResult.user.id, { weekPaymentId: week }) })
    }
    const raw = params.get('jobIds') ?? ''
    const jobIds = [...new Set(raw.split(',').map(id => id.trim()).filter(Boolean))]
    if (jobIds.length === 0 || jobIds.length > MAX_LISTED || jobIds.some(id => id.length > 64)) return bad('Falta el trabajo')
    return NextResponse.json({ success: true, data: await paidProofsOf(authResult.user.id, jobIds) })
  } catch (error) {
    console.error('Error listing pay proofs:', error)
    return bad('Error al cargar las fotos del cobro', 500)
  }
}

// POST - Guarda la foto del reporte de pago (o del depósito, o del talonario)
// antes de anotar el pago. Formulario con `image`, `kind` (payment: pago anotado
// de Por Pago · week: semana de Por Hora · report: el reporte escrito a mano) y
// `companyId`. Devuelve su id, que el pago manda en `proofIds`; si el pago no
// se guarda, la foto se borra sola a los días.
export async function POST(request: NextRequest) {
  try {
    const authResult = await validateSession()
    if (!authResult.success) return authResult.response
    const userId = authResult.user.id

    const form = await formOf(request)
    if (!form) return bad('No llegó la foto')
    const kind = form.get('kind')
    const companyId = form.get('companyId')
    if ((kind !== 'payment' && kind !== 'week' && kind !== 'report') || typeof companyId !== 'string' || !companyId || companyId.length > 64) return bad('Datos inválidos')
    // Solo de una compañía de la cuenta, del modo que toca
    const [pay, hourly] = await Promise.all([
      kind === 'week' ? null : prisma.payCompany.findFirst({ where: { id: companyId, userId }, select: { id: true } }),
      kind === 'payment' ? null : prisma.company.findFirst({ where: { id: companyId, userId }, select: { id: true } }),
    ])
    if (!pay && !hourly) return bad('Compañía no encontrada', 404)

    const images = await imagesFromForm(form, 'image', 1)
    if (!images.ok) return bad(images.error, images.status)

    const limitKey = `pay-proof:${userId}`
    if (await countHits(limitKey, 3600 * 1000) >= MAX_PER_HOUR) return bad('Subiste muchas fotos seguidas. Intenta más tarde.', 429)
    await recordHit(limitKey)

    const saved = await saveProof(userId, { kind, companyId, image: images.value[0] })
    return saved.ok ? NextResponse.json({ success: true, data: { id: saved.id } }, { status: 201 }) : bad(saved.error, saved.status)
  } catch (error) {
    console.error('Error saving pay proof:', error)
    return bad('No se pudo guardar la foto', 500)
  }
}
