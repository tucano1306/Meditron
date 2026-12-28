import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { validateSession } from '@/lib/auth-utils'
import { isPaymentMethod } from '@/lib/payment-jobs'
import { clearPayrollPaid } from '@/lib/fare-jobs'
import { PAID_NEEDS_PROOF, unlinkPaid } from '@/lib/pay-proof'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// POST - Pasa varios trabajos a por cobrar de una vez. Body: ids, status.
// Regla de seguridad: aquí ya no se cobra (status paid, que mandaban «Cobrar
// todo» y las versiones de antes de la app). Un trabajo solo queda cobrado con
// la foto del reporte de pago: «Anotar pago» o «Me pagaron».
export async function POST(request: NextRequest) {
  try {
    const authResult = await validateSession()
    if (!authResult.success) return authResult.response

    const { ids, status, paymentMethod } = await request.json()
    if (!Array.isArray(ids) || ids.length === 0 || ids.length > 500 || !ids.every(id => typeof id === 'string')) {
      return NextResponse.json({ success: false, error: 'Elige al menos un trabajo' }, { status: 400 })
    }
    if (status !== 'paid' && status !== 'pending') {
      return NextResponse.json({ success: false, error: 'Estado de cobro inválido' }, { status: 400 })
    }
    if (paymentMethod !== undefined && paymentMethod !== null && !isPaymentMethod(paymentMethod)) {
      return NextResponse.json({ success: false, error: 'Método de pago inválido' }, { status: 400 })
    }
    if (status === 'paid') return NextResponse.json({ success: false, error: PAID_NEEDS_PROOF }, { status: 400 })

    const userId = authResult.user.id
    const result = await prisma.$transaction(async tx => {
      const updated = await tx.paymentEntry.updateMany({
        where: { id: { in: ids }, userId, completed: true },
        data: { paymentStatus: 'pending', paidAt: null, jobPaymentId: null },
      })
      // Por cobrar otra vez: lo que anotaste que te pagaron se borra y ya no tienen la foto del cobro
      await clearPayrollPaid(tx, userId, ids)
      await unlinkPaid(tx, userId, ids)
      return updated
    }, { maxWait: 10_000, timeout: 30_000 })
    return NextResponse.json({ success: true, data: { updated: result.count } })
  } catch (error) {
    console.error('Error collecting payment jobs:', error)
    return NextResponse.json({ success: false, error: 'Error al actualizar los cobros' }, { status: 500 })
  }
}
