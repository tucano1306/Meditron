import { NextResponse } from 'next/server'

export const dynamic = 'force-dynamic'

/**
 * Versión publicada de la app. La que quedó abierta en el teléfono la compara
 * con la suya para avisar que hay una nueva. Solo es el commit (el repo es público).
 */
export function GET() {
  return NextResponse.json({ version: process.env.NEXT_PUBLIC_APP_VERSION ?? 'dev' })
}
