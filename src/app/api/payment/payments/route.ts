import { NextRequest, NextResponse } from 'next/server'
import { validateSession } from '@/lib/auth-utils'
import { parseCompanyIds } from '@/lib/payment-search'
import { createJobPayment, JobPaymentError, listJobPayments, parseJobPayment } from '@/lib/job-payment-store'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// GET - Pagos anotados de las compañías, del más nuevo al más viejo.
// Con `?companyId=` solo los de esa compañía
export async function GET(request: NextRequest) {
  try {
    const authResult = await validateSession()
    if (!authResult.success) return authResult.response
    const companyIds = parseCompanyIds(new URL(request.url).searchParams)
    return NextResponse.json({ success: true, data: await listJobPayments(authResult.user.id, companyIds) })
  } catch (error) {
    console.error('Error listing job payments:', error)
    return NextResponse.json({ success: false, error: 'No se pudieron cargar los pagos' }, { status: 500 })
  }
}

// POST - Anotar un pago de la compañía: los trabajos que cubre quedan cobrados.
// Body: jobIds, amount, paidOn y, opcionales, netAmount, method, reference, note
export async function POST(request: NextRequest) {
  try {
    const authResult = await validateSession()
    if (!authResult.success) return authResult.response

    const body = await request.json().catch(() => null)
    if (!body || typeof body !== 'object' || Array.isArray(body)) return NextResponse.json({ success: false, error: 'Datos inválidos' }, { status: 400 })
    const parsed = parseJobPayment(body as Record<string, unknown>, false)
    if (!parsed.ok) return NextResponse.json({ success: false, error: parsed.error }, { status: 400 })

    const payment = await createJobPayment(authResult.user.id, parsed.value)
    return NextResponse.json({ success: true, data: payment }, { status: 201 })
  } catch (error) {
    if (error instanceof JobPaymentError) return NextResponse.json({ success: false, error: error.message }, { status: error.status })
    console.error('Error creating job payment:', error)
    return NextResponse.json({ success: false, error: 'No se pudo guardar el pago' }, { status: 500 })
  }
}
