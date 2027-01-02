import { NextResponse } from 'next/server'
import { syncDispatchMailbox } from '@/lib/dispatch-sync'
import { syncMailConnections } from '@/lib/mail-connection-sync'
import { autoStartDue } from '@/lib/dispatch-autostart'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 60

// GET o POST - Lee el buzón de Meditron si nadie lo leyó en el último minuto, y
// también los correos que los choferes conectaron (Hotmail o Gmail), y avisa al
// teléfono de los trabajos que llegaron. Después comienza los próximos
// a los que ya les llegó su hora, de quien lo pidió («Comenzar solos a su
// hora»), con la hora de la recogida. La llama GitHub Actions cada 5 minutos
// (.github/workflows/job-emails.yml) para que todo eso pase aunque nadie tenga
// la app abierta.
//
// Es pública a propósito: no dice nada de nadie, la lectura tiene su candado
// (como mucho una por minuto) y solo empieza los trabajos cuya hora ya llegó
// (cada uno una vez), así que llamarla de más no hace nada.
async function poll() {
  let ok = true
  // El buzón de Meditron y los correos conectados, a la vez
  const [mailbox, connected] = await Promise.all([
    syncDispatchMailbox().catch((error: unknown) => {
      console.error('Error polling dispatch mailbox:', error)
      ok = false
      return null
    }),
    syncMailConnections().catch((error: unknown) => {
      console.error('Error polling connected mail:', error instanceof Error ? error.name : 'unknown')
      ok = false
      return null
    }),
  ])
  const ran = Boolean(mailbox?.ran) || (connected?.checked ?? 0) > 0
  // Después del buzón (un cancelado que acaba de llegar ya no empieza), y
  // aunque el buzón haya fallado
  try {
    await autoStartDue()
  } catch (error) {
    console.error('Error auto-starting upcoming jobs:', error)
    ok = false
  }
  return ok ? NextResponse.json({ success: true, ran }) : NextResponse.json({ success: false }, { status: 500 })
}

export async function GET() {
  return poll()
}

export async function POST() {
  return poll()
}
