import { NextRequest, NextResponse } from 'next/server'
import { validateSession } from '@/lib/auth-utils'
import { parseSince, parseVehicleInput } from '@/lib/vehicle'
import { deleteVehicle, setArchived, setCurrentSince, switchVehicle, updateVehicle, vehicleList } from '@/lib/vehicle-store'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

type Context = { params: Promise<{ id: string }> }
type Outcome = { ok: true; value: unknown } | { ok: false; error: string }

const ID = /^[a-z0-9]{10,40}$/i

const bad = (error: string, status = 400) => NextResponse.json({ success: false, error }, { status })

// PATCH - Cambiar un vehículo según `action`:
//   edit    { make, model, year?, plate?, tankGallons }  corregir sus datos
//   use     { since: { date, time? } }                    empezar a usarlo desde ese momento
//   since   { since: { date, time? } }                    corregir desde cuándo se usa el que está en uso
//   archive / restore                                      ya no lo usa / vuelve a la lista
export async function PATCH(request: NextRequest, context: Context) {
  try {
    const authResult = await validateSession()
    if (!authResult.success) return authResult.response
    const userId = authResult.user.id
    const { id } = await context.params
    if (!ID.test(id)) return bad('Vehículo no encontrado', 404)

    const body = await request.json().catch(() => null)
    if (!body || typeof body !== 'object' || Array.isArray(body)) return bad('Datos inválidos')
    const input = body as Record<string, unknown>

    let outcome: Outcome
    switch (input.action) {
      case 'edit': {
        const parsed = parseVehicleInput(input)
        if (!parsed.ok) return bad(parsed.error)
        outcome = await updateVehicle(userId, id, parsed.value) ? { ok: true, value: null } : { ok: false, error: 'Vehículo no encontrado' }
        break
      }
      case 'use':
      case 'since': {
        const since = parseSince(input.since)
        if (!since.ok) return bad(since.error)
        outcome = input.action === 'use' ? await switchVehicle(userId, id, since.value) : await setCurrentSince(userId, id, since.value)
        break
      }
      case 'archive':
      case 'restore':
        outcome = await setArchived(userId, id, input.action === 'archive')
        break
      default:
        return bad('Acción inválida')
    }
    if (!outcome.ok) return bad(outcome.error)
    return NextResponse.json({ success: true, data: await vehicleList(userId) })
  } catch (error) {
    console.error('Error updating vehicle:', error)
    return bad('No se pudo guardar el vehículo', 500)
  }
}

// DELETE - Borrar un vehículo registrado por error (sin tickets y que no esté en uso)
export async function DELETE(_request: NextRequest, context: Context) {
  try {
    const authResult = await validateSession()
    if (!authResult.success) return authResult.response
    const userId = authResult.user.id
    const { id } = await context.params
    if (!ID.test(id)) return bad('Vehículo no encontrado', 404)

    const outcome = await deleteVehicle(userId, id)
    if (!outcome.ok) return bad(outcome.error)
    return NextResponse.json({ success: true, data: await vehicleList(userId) })
  } catch (error) {
    console.error('Error deleting vehicle:', error)
    return bad('No se pudo borrar el vehículo', 500)
  }
}
