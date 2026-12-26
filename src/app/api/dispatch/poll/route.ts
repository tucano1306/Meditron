import { NextResponse } from 'next/server'
import { syncDispatchMailbox } from '@/lib/dispatch-sync'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 60

// GET o POST - Lee el buzón de Meditron si nadie lo leyó en el último minuto y
// avisa al teléfono de los trabajos que llegaron. La llama GitHub Actions cada
// 5 minutos (.github/workflows/job-emails.yml) para que los avisos lleguen
// aunque nadie tenga la app abierta.
//
// Es pública a propósito: no dice nada de nadie y la lectura tiene su candado
// (como mucho una por minuto), así que llamarla de más no hace nada.
async function poll() {
  try {
    const result = await syncDispatchMailbox()
    return NextResponse.json({ success: true, ran: result.ran })
  } catch (error) {
    console.error('Error polling dispatch mailbox:', error)
    return NextResponse.json({ success: false }, { status: 500 })
  }
}

export async function GET() {
  return poll()
}

export async function POST() {
  return poll()
}
