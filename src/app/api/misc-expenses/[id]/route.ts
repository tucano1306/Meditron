import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { validateSession } from '@/lib/auth-utils'
import { miscSelect, parseMiscInput, serializeMisc } from '@/lib/misc-expense-store'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

type Context = { params: Promise<{ id: string }> }

// PATCH - Corregir un misceláneo del negocio (solo los campos que vienen)
export async function PATCH(request: NextRequest, context: Context) {
  try {
    const authResult = await validateSession()
    if (!authResult.success) return authResult.response
    const userId = authResult.user.id
    const { id } = await context.params

    const body = await request.json().catch(() => null)
    if (!body || typeof body !== 'object' || Array.isArray(body)) return NextResponse.json({ success: false, error: 'Datos inválidos' }, { status: 400 })
    const parsed = parseMiscInput(body as Record<string, unknown>, true)
    if (!parsed.ok) return NextResponse.json({ success: false, error: parsed.error }, { status: 400 })

    const updated = await prisma.miscExpense.updateMany({ where: { id, userId }, data: parsed.value })
    if (updated.count === 0) return NextResponse.json({ success: false, error: 'Gasto no encontrado' }, { status: 404 })
    const row = await prisma.miscExpense.findFirstOrThrow({ where: { id, userId }, select: miscSelect })
    return NextResponse.json({ success: true, data: serializeMisc(row) })
  } catch (error) {
    console.error('Error updating misc expense:', error)
    return NextResponse.json({ success: false, error: 'No se pudo guardar el gasto' }, { status: 500 })
  }
}

// DELETE - Borrar un misceláneo del negocio
export async function DELETE(_request: NextRequest, context: Context) {
  try {
    const authResult = await validateSession()
    if (!authResult.success) return authResult.response
    const { id } = await context.params

    const deleted = await prisma.miscExpense.deleteMany({ where: { id, userId: authResult.user.id } })
    if (deleted.count === 0) return NextResponse.json({ success: false, error: 'Gasto no encontrado' }, { status: 404 })
    return NextResponse.json({ success: true })
  } catch (error) {
    console.error('Error deleting misc expense:', error)
    return NextResponse.json({ success: false, error: 'No se pudo borrar el gasto' }, { status: 500 })
  }
}
