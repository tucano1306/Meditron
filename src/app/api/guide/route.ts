import { NextResponse } from 'next/server'
import { validateSession } from '@/lib/auth-utils'
import { getGuideProgress } from '@/lib/guide-store'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// GET - Qué niveles de la guía para empezar ya hizo la persona
export async function GET() {
  try {
    const authResult = await validateSession()
    if (!authResult.success) return authResult.response
    return NextResponse.json({ success: true, data: await getGuideProgress(authResult.user.id) })
  } catch (error) {
    console.error('Error loading guide progress:', error)
    return NextResponse.json({ success: false, error: 'Error al cargar tu progreso' }, { status: 500 })
  }
}
