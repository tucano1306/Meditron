import type { NextRequest } from 'next/server'
import { startConnect } from '@/lib/mail-connect-flow'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// GET - «Conectar mi Gmail»: a la página de Google donde el chofer le da
// permiso a Meditron para leer su correo
export function GET(request: NextRequest) {
  return startConnect(request, 'google')
}
