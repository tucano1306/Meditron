import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { validateSession } from '@/lib/auth-utils'
import { VEHICLES } from '@/lib/payment-jobs'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const KNOWN = new Set(VEHICLES.map(v => v.value))

// GET - Tipos de vehículo que el chofer escribió antes (los más usados primero),
// aparte de los de la lista, para elegirlos otra vez
export async function GET() {
  try {
    const authResult = await validateSession()
    if (!authResult.success) return authResult.response

    const groups = await prisma.paymentEntry.groupBy({
      by: ['vehicle'],
      where: { userId: authResult.user.id, vehicle: { not: null } },
      _count: { vehicle: true },
      orderBy: { _count: { vehicle: 'desc' } },
      take: 30,
    })
    const custom = groups.map(g => g.vehicle).filter((v): v is string => !!v && !KNOWN.has(v)).slice(0, 20)
    return NextResponse.json({ success: true, data: custom })
  } catch (error) {
    console.error('Error listing payment vehicles:', error)
    return NextResponse.json({ success: false, error: 'Error al obtener los vehículos' }, { status: 500 })
  }
}
