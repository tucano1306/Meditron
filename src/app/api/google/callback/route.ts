import type { NextRequest } from 'next/server'
import { finishConnect } from '@/lib/mail-connect-flow'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// GET - El regreso de Google después del permiso (la dirección de regreso
// registrada en Google Cloud): guarda la conexión y vuelve a Configuración
export function GET(request: NextRequest) {
  return finishConnect(request, 'google')
}
