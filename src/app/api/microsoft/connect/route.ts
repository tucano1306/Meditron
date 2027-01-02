import type { NextRequest } from 'next/server'
import { startConnect } from '@/lib/mail-connect-flow'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// GET - «Conectar mi Hotmail»: a la página de Microsoft donde el chofer le da
// permiso a Meditron para leer su correo (Hotmail, Outlook, Live)
export function GET(request: NextRequest) {
  return startConnect(request, 'microsoft')
}
