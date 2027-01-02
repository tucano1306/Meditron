import { NextRequest, NextResponse } from 'next/server'
import { validateSession } from '@/lib/auth-utils'
import { companyChoices, dispatchAddressOf, inboxOf, isMissingTable, setInboxSettings, upcomingCount } from '@/lib/dispatch-store'
import { withDispatchTables } from '@/lib/dispatch-schema'
import { mailboxStatus } from '@/lib/dispatch-sync'
import { configuredProviders } from '@/lib/mail-oauth'
import { connectionsOf, type MailConnectionView } from '@/lib/mail-connection-store'
import type { DispatchInbox } from '@prisma/client'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const NO_TABLES = 'Falta actualizar la base de datos para recibir trabajos por correo'

async function viewOf(userId: string, inbox: DispatchInbox) {
  const [choices, mailbox, upcoming, connections] = await Promise.all([
    companyChoices(userId),
    mailboxStatus(),
    upcomingCount(userId),
    // Si la tabla no se pudo crear, la pantalla sigue con el reenvío
    connectionsOf(userId).catch((): MailConnectionView[] => []),
  ])
  return {
    address: dispatchAddressOf(inbox.token),
    carPayCompanyId: inbox.carPayCompanyId,
    busCompanyId: inbox.busCompanyId,
    /** «Comenzar solos a su hora» (viene encendido) */
    autoStart: inbox.autoStartOffAt === null,
    lastMailAt: inbox.lastMailAt?.toISOString() ?? null,
    /** Cuántos trabajos tiene en Próximos ahora */
    upcoming,
    ...choices,
    mailbox,
    /** Los correos que Meditron lee directo (Hotmail o Gmail) y cuáles se pueden conectar */
    connections,
    providers: configuredProviders(),
  }
}

// GET - Tu dirección de Meditron para reenviar los trabajos, tu correo
// conectado, a qué compañía va cada clase de vehículo y cómo está el buzón
export async function GET() {
  try {
    const authResult = await validateSession()
    if (!authResult.success) return authResult.response
    const userId = authResult.user.id
    // La primera vez, si la base no tiene las tablas, se crean
    const inbox = await withDispatchTables(() => inboxOf(userId))
    return NextResponse.json({ success: true, data: await viewOf(userId, inbox) })
  } catch (error) {
    if (isMissingTable(error)) return NextResponse.json({ success: false, error: NO_TABLES }, { status: 503 })
    console.error('Error loading dispatch inbox:', error)
    return NextResponse.json({ success: false, error: 'Error al cargar los trabajos por correo' }, { status: 500 })
  }
}

// PATCH - A qué compañía van los trabajos en carro y los de bus, y si los
// próximos empiezan solos a su hora ({ autoStart: true | false })
export async function PATCH(request: NextRequest) {
  try {
    const authResult = await validateSession()
    if (!authResult.success) return authResult.response
    const userId = authResult.user.id
    const body = await request.json().catch(() => null) as Record<string, unknown> | null
    if (!body || typeof body !== 'object' || Array.isArray(body)) return NextResponse.json({ success: false, error: 'Datos inválidos' }, { status: 400 })
    const saved = await withDispatchTables(() => setInboxSettings(userId, body))
    if (!saved.ok) return NextResponse.json({ success: false, error: saved.error }, { status: 400 })
    return NextResponse.json({ success: true, data: await viewOf(userId, saved.value) })
  } catch (error) {
    if (isMissingTable(error)) return NextResponse.json({ success: false, error: NO_TABLES }, { status: 503 })
    console.error('Error saving dispatch inbox:', error)
    return NextResponse.json({ success: false, error: 'Error al guardar' }, { status: 500 })
  }
}
