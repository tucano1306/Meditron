import { NextRequest, NextResponse } from 'next/server'
import { validateSession } from '@/lib/auth-utils'
import { getUserCompany } from '@/lib/company-store'
import { fillUnfilled } from '@/lib/pay-guide-store'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// POST - Suma a los trabajos por cobrar la propina de su vehículo, el driving
// time de su nota y las horas garantizadas, según lo acordado con la compañía:
// { sameTip } dice si la propina en cash del mismo monto es esa (sin contestar,
// en esos la propina no se suma). A los ya cobrados solo les pone la garantía.
export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    const authResult = await validateSession()
    if (!authResult.success) return authResult.response
    const { id } = await context.params
    const company = await getUserCompany(authResult.user.id, id)
    if (!company) return NextResponse.json({ success: false, error: 'Compañía no encontrada' }, { status: 404 })
    const body = await request.json().catch(() => null) as { sameTip?: unknown } | null
    const sameTip = typeof body?.sameTip === 'boolean' ? body.sameTip : null
    return NextResponse.json({ success: true, data: await fillUnfilled(authResult.user.id, company, sameTip) })
  } catch (error) {
    console.error('Error filling jobs with the pay guide:', error)
    return NextResponse.json({ success: false, error: 'Error al sumar lo acordado con la compañía' }, { status: 500 })
  }
}
