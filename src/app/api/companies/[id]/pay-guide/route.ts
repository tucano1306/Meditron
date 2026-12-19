import { NextRequest, NextResponse } from 'next/server'
import { validateSession } from '@/lib/auth-utils'
import { getUserCompany } from '@/lib/company-store'
import { fillUnfilled } from '@/lib/pay-guide-store'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// POST - Suma a los trabajos por cobrar la propina de su vehículo y el driving
// time de su nota, según lo acordado con la compañía
export async function POST(_request: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    const authResult = await validateSession()
    if (!authResult.success) return authResult.response
    const { id } = await context.params
    const company = await getUserCompany(authResult.user.id, id)
    if (!company) return NextResponse.json({ success: false, error: 'Compañía no encontrada' }, { status: 404 })
    return NextResponse.json({ success: true, data: await fillUnfilled(authResult.user.id, company) })
  } catch (error) {
    console.error('Error filling jobs with the pay guide:', error)
    return NextResponse.json({ success: false, error: 'Error al sumar la propina y el driving time' }, { status: 500 })
  }
}
