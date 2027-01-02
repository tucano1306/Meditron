import type { NextRequest } from 'next/server'
import { finishConnect } from '@/lib/mail-connect-flow'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// GET - El regreso de Microsoft después del permiso (la dirección de regreso
// registrada en Azure): guarda la conexión y vuelve a Configuración
export function GET(request: NextRequest) {
  return finishConnect(request, 'microsoft')
}
