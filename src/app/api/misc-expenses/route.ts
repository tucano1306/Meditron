import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { validateSession } from '@/lib/auth-utils'
import { miscSelect, parseMiscInput, serializeMisc } from '@/lib/misc-expense-store'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// POST - Anotar un misceláneo del negocio que no es de un trabajo
// (se listan con los gastos del viaje: GET /api/payment/expenses)
export async function POST(request: NextRequest) {
  try {
    const authResult = await validateSession()
    if (!authResult.success) return authResult.response

    const body = await request.json().catch(() => null)
    if (!body || typeof body !== 'object' || Array.isArray(body)) return NextResponse.json({ success: false, error: 'Datos inválidos' }, { status: 400 })
    const parsed = parseMiscInput(body as Record<string, unknown>, false)
    if (!parsed.ok) return NextResponse.json({ success: false, error: parsed.error }, { status: 400 })
    const { date, amount, note } = parsed.value
    if (!date || amount === undefined || !note) return NextResponse.json({ success: false, error: 'Datos inválidos' }, { status: 400 })

    const row = await prisma.miscExpense.create({
      data: { userId: authResult.user.id, date, amount, note },
      select: miscSelect,
    })
    return NextResponse.json({ success: true, data: serializeMisc(row) }, { status: 201 })
  } catch (error) {
    console.error('Error creating misc expense:', error)
    return NextResponse.json({ success: false, error: 'No se pudo guardar el gasto' }, { status: 500 })
  }
}
