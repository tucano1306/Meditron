import { NextRequest, NextResponse } from 'next/server'
import { validateSession } from '@/lib/auth-utils'
import { parseSubscription, pushPublicKey, removeSubscription, saveSubscription, subscriptionCount } from '@/lib/push'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// GET - La llave pública para que este teléfono se suscriba a los avisos, y
// cuántos teléfonos tuyos ya los reciben
export async function GET() {
  try {
    const authResult = await validateSession()
    if (!authResult.success) return authResult.response
    const [publicKey, devices] = await Promise.all([pushPublicKey(), subscriptionCount(authResult.user.id)])
    return NextResponse.json({ success: true, data: { publicKey, devices } })
  } catch (error) {
    console.error('Error reading push key:', error)
    return NextResponse.json({ success: false, error: 'No se pudieron preparar los avisos' }, { status: 500 })
  }
}

// POST - Este teléfono recibe los avisos de tus trabajos. Con `previous` (el
// navegador renovó la suscripción) la de antes se olvida
export async function POST(request: NextRequest) {
  try {
    const authResult = await validateSession()
    if (!authResult.success) return authResult.response
    const body = await request.json().catch(() => null) as { subscription?: unknown; previous?: unknown } | null
    const subscription = parseSubscription(body?.subscription)
    if (!subscription) return NextResponse.json({ success: false, error: 'Este teléfono no mandó una suscripción válida' }, { status: 400 })
    if (typeof body?.previous === 'string' && body.previous !== subscription.endpoint) {
      await removeSubscription(authResult.user.id, body.previous)
    }
    await saveSubscription(authResult.user.id, subscription)
    return NextResponse.json({ success: true })
  } catch (error) {
    console.error('Error saving push subscription:', error)
    return NextResponse.json({ success: false, error: 'No se pudieron activar los avisos' }, { status: 500 })
  }
}

// DELETE - Este teléfono deja de recibir los avisos
export async function DELETE(request: NextRequest) {
  try {
    const authResult = await validateSession()
    if (!authResult.success) return authResult.response
    const body = await request.json().catch(() => null) as { endpoint?: unknown } | null
    if (typeof body?.endpoint !== 'string' || body.endpoint.length > 2048) {
      return NextResponse.json({ success: false, error: 'Falta el teléfono' }, { status: 400 })
    }
    await removeSubscription(authResult.user.id, body.endpoint)
    return NextResponse.json({ success: true })
  } catch (error) {
    console.error('Error removing push subscription:', error)
    return NextResponse.json({ success: false, error: 'No se pudieron quitar los avisos' }, { status: 500 })
  }
}
