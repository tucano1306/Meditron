import { NextRequest, NextResponse } from 'next/server'
import { validateSession } from '@/lib/auth-utils'
import { prisma } from '@/lib/prisma'
import type { DutyChange, DutyState } from '@/lib/duty'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// GET - Si el chofer está on duty y desde cuándo
export async function GET() {
  try {
    const authResult = await validateSession()
    if (!authResult.success) return authResult.response
    const user = await prisma.user.findUnique({ where: { id: authResult.user.id }, select: { onDutySince: true } })
    const data: DutyState = { onDutySince: user?.onDutySince?.toISOString() ?? null }
    return NextResponse.json({ success: true, data })
  } catch (error) {
    console.error('Error getting duty status:', error)
    return NextResponse.json({ success: false, error: 'Error al cargar tu estado' }, { status: 500 })
  }
}

// PUT { onDuty: boolean } - Ponerse on duty (desde ahora) u off duty (desde
// ahora). Si ya estaba así, no cambia nada (on duty conserva su hora de inicio).
// Devuelve desde cuándo estaba en el estado anterior: cuánto trabajó o descansó.
export async function PUT(request: NextRequest) {
  try {
    const authResult = await validateSession()
    if (!authResult.success) return authResult.response
    const body = await request.json().catch(() => null)
    if (!body || typeof body.onDuty !== 'boolean') return NextResponse.json({ success: false, error: 'Datos inválidos' }, { status: 400 })

    const userId = authResult.user.id
    const now = new Date()
    const current = await prisma.user.findUnique({ where: { id: userId }, select: { onDutySince: true, offDutySince: true } })
    const previous = current?.onDutySince ?? null
    const changed = body.onDuty === (previous === null)
    const next = body.onDuty ? previous ?? now : null
    // Lo que descansó solo cuenta al pasar de off duty a on duty
    const previousOff = changed && body.onDuty ? current?.offDutySince ?? null : null
    if (changed) {
      await prisma.user.update({
        where: { id: userId },
        data: { onDutySince: next, offDutySince: body.onDuty ? null : now },
      })
    }
    const data: DutyChange = {
      onDutySince: next?.toISOString() ?? null,
      previousSince: previous?.toISOString() ?? null,
      previousOffSince: previousOff?.toISOString() ?? null,
      at: now.toISOString(),
    }
    return NextResponse.json({ success: true, data })
  } catch (error) {
    console.error('Error saving duty status:', error)
    return NextResponse.json({ success: false, error: 'No se pudo cambiar tu estado' }, { status: 500 })
  }
}
