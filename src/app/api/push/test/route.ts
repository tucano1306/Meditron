import { after, NextRequest, NextResponse } from 'next/server'
import { validateSession } from '@/lib/auth-utils'
import { testAlert } from '@/lib/job-alerts'
import { sendPushToUser, subscriptionCount } from '@/lib/push'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
// La prueba con la app cerrada espera unos segundos antes de mandar el aviso
export const maxDuration = 30

/** Lo que espera la prueba con la app cerrada: lo justo para bloquear el teléfono */
const LATER_SECONDS = 10

// POST - Un aviso de prueba a tus teléfonos, para ver y oír cómo llegan: un
// trabajo de ejemplo. Con { later: true } llega a los 10 segundos, para probarlo
// con la app cerrada. Dice a cuántos teléfonos llegó (o a cuántos irá)
export async function POST(request: NextRequest) {
  try {
    const authResult = await validateSession()
    if (!authResult.success) return authResult.response
    const userId = authResult.user.id
    const body = await request.json().catch(() => null) as { mode?: unknown; later?: unknown } | null
    const mode = body?.mode === 'hourly' ? 'hourly' : 'payment'
    if (body?.later === true) {
      const devices = await subscriptionCount(userId)
      if (devices > 0) {
        // Después de responder: la app ya puede cerrarse
        after(async () => {
          await new Promise(resolve => setTimeout(resolve, LATER_SECONDS * 1000))
          await sendPushToUser(userId, testAlert(mode, Date.now())).catch(error => console.error('Error sending later test push:', error))
        })
      }
      return NextResponse.json({ success: true, data: { delivered: null, devices, seconds: LATER_SECONDS } })
    }
    const delivered = await sendPushToUser(userId, testAlert(mode, Date.now()))
    return NextResponse.json({ success: true, data: { delivered } })
  } catch (error) {
    console.error('Error sending test push:', error)
    return NextResponse.json({ success: false, error: 'No se pudo mandar el aviso de prueba' }, { status: 500 })
  }
}
