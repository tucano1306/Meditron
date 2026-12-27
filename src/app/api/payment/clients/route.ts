import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { validateSession } from '@/lib/auth-utils'
import { companyUpcoming } from '@/lib/dispatch-store'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const MAX_NAMES = 30

/** Sin repetir el mismo nombre escrito distinto ("ana prueba" y "Ana  Prueba"); queda el primero */
function uniqueNames(names: readonly (string | null)[]): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const name of names) {
    const text = name?.replaceAll(/\s+/g, ' ').trim()
    const key = text?.toLowerCase()
    if (!text || !key || seen.has(key)) continue
    seen.add(key)
    out.push(text)
  }
  return out.slice(0, MAX_NAMES)
}

/**
 * Los pasajeros de una compañía de Por Pago, solo los suyos: primero los de
 * sus próximos (el más cercano primero, los mismos que llevan estrellas) y
 * después los de sus trabajos (los más frecuentes primero). Así el nombre se
 * escribe igual que en el próximo y la app reconoce cuando repite.
 */
async function companyPassengers(userId: string, companyId: string): Promise<string[] | null> {
  const company = await prisma.payCompany.findFirst({ where: { id: companyId, userId }, select: { id: true } })
  if (!company) return null
  const [upcoming, past] = await Promise.all([
    companyUpcoming(userId, 'payment', companyId),
    prisma.jobFare.groupBy({
      by: ['passenger'],
      where: { userId, passenger: { not: null }, entry: { userId, companyId } },
      _count: { passenger: true },
      orderBy: { _count: { passenger: 'desc' } },
      take: MAX_NAMES,
    }),
  ])
  return uniqueNames([...upcoming.map(job => job.passenger), ...past.map(group => group.passenger)])
}

// GET - Clientes usados antes (los más frecuentes primero), para sugerirlos al escribir.
// Con ?companyId=…: los pasajeros de esa compañía (nunca los de otra).
export async function GET(request: NextRequest) {
  try {
    const authResult = await validateSession()
    if (!authResult.success) return authResult.response
    const userId = authResult.user.id

    const companyId = request.nextUrl.searchParams.get('companyId')
    if (companyId) {
      const names = await companyPassengers(userId, companyId)
      if (!names) return NextResponse.json({ success: false, error: 'Compañía no encontrada' }, { status: 404 })
      return NextResponse.json({ success: true, data: names })
    }

    const groups = await prisma.paymentEntry.groupBy({
      by: ['client'],
      where: { userId, client: { not: null } },
      _count: { client: true },
      orderBy: { _count: { client: 'desc' } },
      take: MAX_NAMES,
    })
    return NextResponse.json({ success: true, data: groups.map(g => g.client).filter(Boolean) })
  } catch (error) {
    console.error('Error listing payment clients:', error)
    return NextResponse.json({ success: false, error: 'Error al obtener los clientes' }, { status: 500 })
  }
}
