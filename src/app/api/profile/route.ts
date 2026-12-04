import { NextRequest, NextResponse } from 'next/server'
import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { validateSession } from '@/lib/auth-utils'
import { cleanProfileText, MAX_PROFILE_FIELD } from '@/lib/report-identity'
import { isWorkType } from '@/lib/work-profiles'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// isAppOwner solo se lee: ninguna ruta lo cambia
const profileSelect = { name: true, businessName: true, workType: true, isAppOwner: true } satisfies Prisma.UserSelect

/** Lo que se devuelve: un tipo de trabajo que ya no existe se trata como ninguno */
function serialize(user: Prisma.UserGetPayload<{ select: typeof profileSelect }>) {
  return { ...user, workType: isWorkType(user.workType) ? user.workType : null }
}

// GET - Nombre, empresa y tipo de trabajo de la persona
export async function GET() {
  try {
    const authResult = await validateSession()
    if (!authResult.success) return authResult.response

    const user = await prisma.user.findUnique({ where: { id: authResult.user.id }, select: profileSelect })
    if (!user) return NextResponse.json({ success: false, error: 'Usuario no encontrado' }, { status: 404 })
    return NextResponse.json({ success: true, data: serialize(user) })
  } catch (error) {
    console.error('Error loading profile:', error)
    return NextResponse.json({ success: false, error: 'Error al cargar tu perfil' }, { status: 500 })
  }
}

// PATCH - Nombre completo y empresa con que la persona aparece en sus reportes
// (name obligatorio y businessName opcional; vacío lo quita) y/o a qué se
// dedica (workType). Sin workType, name es obligatorio como siempre.
export async function PATCH(request: NextRequest) {
  try {
    const authResult = await validateSession()
    if (!authResult.success) return authResult.response

    const body = await request.json()
    if (!body || typeof body !== 'object') {
      return NextResponse.json({ success: false, error: 'Datos inválidos' }, { status: 400 })
    }
    const data: Prisma.UserUpdateInput = {}

    if (body.workType !== undefined) {
      if (!isWorkType(body.workType)) {
        return NextResponse.json({ success: false, error: 'Elige a qué te dedicas' }, { status: 400 })
      }
      data.workType = body.workType
    }

    if (body.name !== undefined || body.workType === undefined) {
      if (typeof body.name !== 'string' || (body.businessName != null && typeof body.businessName !== 'string')) {
        return NextResponse.json({ success: false, error: 'Datos inválidos' }, { status: 400 })
      }
      const name = cleanProfileText(body.name)
      const businessName = cleanProfileText(body.businessName ?? '') || null
      if (!name) {
        return NextResponse.json({ success: false, error: 'Escribe tu nombre' }, { status: 400 })
      }
      if (name.length > MAX_PROFILE_FIELD || (businessName?.length ?? 0) > MAX_PROFILE_FIELD) {
        return NextResponse.json({ success: false, error: `Máximo ${MAX_PROFILE_FIELD} letras` }, { status: 400 })
      }
      data.name = name
      data.businessName = businessName
    }

    const user = await prisma.user.update({
      where: { id: authResult.user.id },
      data,
      select: profileSelect,
    })
    return NextResponse.json({ success: true, data: serialize(user) })
  } catch (error) {
    console.error('Error updating profile:', error)
    return NextResponse.json({ success: false, error: 'Error al guardar tu perfil' }, { status: 500 })
  }
}
