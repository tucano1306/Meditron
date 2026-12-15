import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { validateSession } from '@/lib/auth-utils'
import { isPaymentMethod } from '@/lib/payment-jobs'
import { COLLECT_NEEDS_CLOSE, COUNTED_JOBS } from '@/lib/payment-store'
import { clearPayrollPaid } from '@/lib/fare-jobs'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// POST - Marca varios trabajos como cobrados o por cobrar de una vez.
// Body: ids, status (paid|pending) y, al cobrar, el método de pago (opcional)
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

    const userId = authResult.user.id
    // Solo se cobran los cerrados: uno en curso sigue por cobrar
    const result = await prisma.$transaction(async tx => {
      const updated = await tx.paymentEntry.updateMany({
        where: { id: { in: ids }, userId, ...(status === 'paid' ? COUNTED_JOBS : { completed: true }) },
        data: status === 'paid'
          ? { paymentStatus: 'paid', paidAt: new Date(), ...(paymentMethod ? { paymentMethod } : {}) }
          : { paymentStatus: 'pending', paidAt: null, jobPaymentId: null },
      })
      // Por cobrar otra vez: lo que anotaste que te pagaron se borra
      if (status === 'pending') await clearPayrollPaid(tx, userId, ids)
      return updated
    }, { maxWait: 10_000, timeout: 30_000 })
    if (status === 'paid' && result.count === 0) return NextResponse.json({ success: false, error: COLLECT_NEEDS_CLOSE }, { status: 400 })
    return NextResponse.json({ success: true, data: { updated: result.count } })
  } catch (error) {
    console.error('Error collecting payment jobs:', error)
    return NextResponse.json({ success: false, error: 'Error al actualizar los cobros' }, { status: 500 })
  }
}
