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

// PUT { onDuty: boolean } - Ponerse on duty (desde ahora) u off duty. Si ya
// estaba así, no cambia nada (on duty conserva su hora de inicio).
export async function PUT(request: NextRequest) {
  try {
    const authResult = await validateSession()
    if (!authResult.success) return authResult.response
    const body = await request.json().catch(() => null)
    if (!body || typeof body.onDuty !== 'boolean') return NextResponse.json({ success: false, error: 'Datos inválidos' }, { status: 400 })

    const userId = authResult.user.id
    const now = new Date()
    const current = await prisma.user.findUnique({ where: { id: userId }, select: { onDutySince: true } })
    const previous = current?.onDutySince ?? null
    const next = body.onDuty ? previous ?? now : null
    if (next?.getTime() !== previous?.getTime()) {
      await prisma.user.update({ where: { id: userId }, data: { onDutySince: next } })
    }
    const data: DutyChange = { onDutySince: next?.toISOString() ?? null, previousSince: previous?.toISOString() ?? null, at: now.toISOString() }
    return NextResponse.json({ success: true, data })
  } catch (error) {
    console.error('Error saving duty status:', error)
    return NextResponse.json({ success: false, error: 'No se pudo cambiar tu estado' }, { status: 500 })
  }
}
