import { NextRequest, NextResponse } from 'next/server'
import { validateSession } from '@/lib/auth-utils'
import { isMailProvider } from '@/lib/mail-oauth'
import { connectionsOf, removeConnection } from '@/lib/mail-connection-store'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// DELETE ?provider=microsoft|google - Desconecta ese correo: Meditron deja de
// leerlo y borra las llaves guardadas. Los trabajos que ya llegaron se quedan
export async function DELETE(request: NextRequest) {
  try {
    const authResult = await validateSession()
    if (!authResult.success) return authResult.response
    const provider = request.nextUrl.searchParams.get('provider')
    if (!isMailProvider(provider)) return NextResponse.json({ success: false, error: 'Datos inválidos' }, { status: 400 })
    await removeConnection(authResult.user.id, provider)
    return NextResponse.json({ success: true, data: await connectionsOf(authResult.user.id) })
  } catch (error) {
    console.error('Error removing mail connection:', error instanceof Error ? error.name : 'unknown')
    return NextResponse.json({ success: false, error: 'No se pudo desconectar' }, { status: 500 })
  }
}
