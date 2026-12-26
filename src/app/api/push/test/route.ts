import { NextRequest, NextResponse } from 'next/server'
import { validateSession } from '@/lib/auth-utils'
import { sendPushToUser } from '@/lib/push'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// POST - Un aviso de prueba a tus teléfonos, para ver y oír cómo llegan. Dice a
// cuántos llegó
export async function POST(request: NextRequest) {
  try {
    const authResult = await validateSession()
    if (!authResult.success) return authResult.response
    const body = await request.json().catch(() => null) as { mode?: unknown } | null
    const delivered = await sendPushToUser(authResult.user.id, {
      kind: 'test',
      tag: 'test',
      url: body?.mode === 'hourly' ? '/dashboard/hourly' : '/dashboard/payment',
      title: 'Así te avisa Meditron',
      body: 'Cuando llegue un trabajo nuevo por correo, te sonará y vibrará así.',
    })
    return NextResponse.json({ success: true, data: { delivered } })
  } catch (error) {
    console.error('Error sending test push:', error)
    return NextResponse.json({ success: false, error: 'No se pudo mandar el aviso de prueba' }, { status: 500 })
  }
}
