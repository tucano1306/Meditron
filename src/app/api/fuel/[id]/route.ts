import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { validateSession } from '@/lib/auth-utils'
import { fuelSelect, parseFuelInput, serializeFuel } from '@/lib/fuel-store'
import { ownsVehicle } from '@/lib/vehicle-store'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

type Context = { params: Promise<{ id: string }> }

// PATCH - Corregir un ticket (solo los campos que vienen)
export async function PATCH(request: NextRequest, context: Context) {
  try {
    const authResult = await validateSession()
    if (!authResult.success) return authResult.response
    const userId = authResult.user.id
    const { id } = await context.params

    const body = await request.json().catch(() => null)
    if (!body || typeof body !== 'object' || Array.isArray(body)) return NextResponse.json({ success: false, error: 'Datos inválidos' }, { status: 400 })
    const input = body as Record<string, unknown>
    const parsed = parseFuelInput(input, true)
    if (!parsed.ok) return NextResponse.json({ success: false, error: parsed.error }, { status: 400 })
    // Cambiar de vehículo: solo a uno suyo
    if (typeof input.vehicleId === 'string' && !await ownsVehicle(userId, input.vehicleId)) {
      return NextResponse.json({ success: false, error: 'Ese vehículo no es tuyo' }, { status: 400 })
    }

    const updated = await prisma.fuelExpense.updateMany({ where: { id, userId }, data: parsed.value })
    if (updated.count === 0) return NextResponse.json({ success: false, error: 'Ticket no encontrado' }, { status: 404 })
    const row = await prisma.fuelExpense.findFirstOrThrow({ where: { id, userId }, select: fuelSelect })
    return NextResponse.json({ success: true, data: serializeFuel(row) })
  } catch (error) {
    console.error('Error updating fuel expense:', error)
    return NextResponse.json({ success: false, error: 'Error al guardar el ticket' }, { status: 500 })
  }
}

// DELETE - Borrar un ticket (y su foto)
export async function DELETE(_request: NextRequest, context: Context) {
  try {
    const authResult = await validateSession()
    if (!authResult.success) return authResult.response
    const { id } = await context.params

    const deleted = await prisma.fuelExpense.deleteMany({ where: { id, userId: authResult.user.id } })
    if (deleted.count === 0) return NextResponse.json({ success: false, error: 'Ticket no encontrado' }, { status: 404 })
    return NextResponse.json({ success: true })
  } catch (error) {
    console.error('Error deleting fuel expense:', error)
    return NextResponse.json({ success: false, error: 'No se pudo borrar el ticket' }, { status: 500 })
  }
}
