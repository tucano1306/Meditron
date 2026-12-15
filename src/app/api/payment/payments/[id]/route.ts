import { NextRequest, NextResponse } from 'next/server'
import { validateSession } from '@/lib/auth-utils'
import { deleteJobPayment, JobPaymentError, parseJobPayment, updateJobPayment } from '@/lib/job-payment-store'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

type Context = { params: Promise<{ id: string }> }

// PATCH - Corregir un pago (solo los campos que vienen). Con `jobIds`, los
// trabajos que ya no cubre vuelven a por cobrar
export async function PATCH(request: NextRequest, context: Context) {
  try {
    const authResult = await validateSession()
    if (!authResult.success) return authResult.response
    const { id } = await context.params

    const body = await request.json().catch(() => null)
    if (!body || typeof body !== 'object' || Array.isArray(body)) return NextResponse.json({ success: false, error: 'Datos inválidos' }, { status: 400 })
    const parsed = parseJobPayment(body as Record<string, unknown>, true)
    if (!parsed.ok) return NextResponse.json({ success: false, error: parsed.error }, { status: 400 })

    return NextResponse.json({ success: true, data: await updateJobPayment(authResult.user.id, id, parsed.value) })
  } catch (error) {
    if (error instanceof JobPaymentError) return NextResponse.json({ success: false, error: error.message }, { status: error.status })
    console.error('Error updating job payment:', error)
    return NextResponse.json({ success: false, error: 'No se pudo guardar el pago' }, { status: 500 })
  }
}

// DELETE - Quitar un pago: sus trabajos vuelven a por cobrar
export async function DELETE(_request: NextRequest, context: Context) {
  try {
    const authResult = await validateSession()
    if (!authResult.success) return authResult.response
    const { id } = await context.params
    await deleteJobPayment(authResult.user.id, id)
    return NextResponse.json({ success: true })
  } catch (error) {
    if (error instanceof JobPaymentError) return NextResponse.json({ success: false, error: error.message }, { status: error.status })
    console.error('Error deleting job payment:', error)
    return NextResponse.json({ success: false, error: 'No se pudo quitar el pago' }, { status: 500 })
  }
}
