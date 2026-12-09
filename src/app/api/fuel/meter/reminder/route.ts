import { NextResponse } from 'next/server'
import { validateSession } from '@/lib/auth-utils'
import { getFloridaDateString } from '@/lib/utils'
import { tripReminder } from '@/lib/trip-reminder'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// GET - Si hay que pedirle al chofer la foto del Trip (al terminar un trabajo o la que faltó ayer)
export async function GET() {
  try {
    const authResult = await validateSession()
    if (!authResult.success) return authResult.response
    return NextResponse.json({ success: true, data: await tripReminder(authResult.user.id, getFloridaDateString()) })
  } catch (error) {
    console.error('Error getting trip reminder:', error)
    return NextResponse.json({ success: false, error: 'Error al revisar el Trip del día' }, { status: 500 })
  }
}
