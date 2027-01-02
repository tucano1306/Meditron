// La ida y el regreso del permiso para leer el correo: «Conectar mi Hotmail» o
// «Conectar mi Gmail» manda al chofer a la página de Microsoft o Google
// (/api/microsoft/connect, /api/google/connect) y ellos lo devuelven a
// /api/microsoft/callback o /api/google/callback, que son las direcciones de
// regreso registradas en Azure y en Google Cloud. El state y el verificador de
// PKCE viajan en una cookie cifrada que solo lee el servidor, atada al usuario
// de la sesión. Al final vuelve a Configuración con cómo salió
// (?correo=conectado|cancelado|sin-permiso|sin-buzon|no-disponible|error&p=…)
// y, si falló, el código que dio Microsoft o Google. Solo servidor.

import { NextResponse, type NextRequest } from 'next/server'
import { auth } from './auth'
import { authorizeUrlOf, checkMailbox, exchangeCode, randomToken, type MailProvider } from './mail-oauth'
import { saveConnection } from './mail-connection-store'
import { canSeal, openSecret, sealSecret } from './secret-box'
import { returnPath, type ConnectOutcome } from './mail-connect-shared'

const COOKIE = 'meditron_mail_connect'
/** Tiempo para dar el permiso */
const MAX_AGE_S = 15 * 60

interface Pending {
  provider: MailProvider
  state: string
  verifier: string
  userId: string
  at: number
}

/** La dirección de regreso: la misma que se registró (en producción, la de Vercel) */
function redirectUriOf(request: NextRequest, provider: MailProvider): string {
  return new URL(`/api/${provider}/callback`, request.nextUrl.origin).toString()
}

function back(request: NextRequest, provider: MailProvider, outcome: ConnectOutcome, code: string | null = null): NextResponse {
  const response = NextResponse.redirect(new URL(returnPath(outcome, provider, code), request.nextUrl.origin), 303)
  response.cookies.delete({ name: COOKIE, path: '/api' })
  return response
}

/** GET /api/{provider}/connect: a la página del permiso de Microsoft o Google */
export async function startConnect(request: NextRequest, provider: MailProvider): Promise<NextResponse> {
  const session = await auth()
  const userId = session?.user?.id
  if (!userId) return NextResponse.redirect(new URL('/login', request.nextUrl.origin), 303)
  const state = randomToken()
  const verifier = randomToken()
  const target = canSeal() ? authorizeUrlOf(provider, { redirectUri: redirectUriOf(request, provider), state, verifier }) : null
  if (!target) return back(request, provider, 'no-disponible')
  const pending: Pending = { provider, state, verifier, userId, at: Date.now() }
  const response = NextResponse.redirect(target, 303)
  response.cookies.set({
    name: COOKIE,
    value: sealSecret(JSON.stringify(pending)),
    httpOnly: true,
    secure: request.nextUrl.protocol === 'https:',
    // Microsoft y Google vuelven con un enlace normal: la cookie viaja (Lax)
    sameSite: 'lax',
    path: '/api',
    maxAge: MAX_AGE_S,
  })
  return response
}

function pendingOf(request: NextRequest): Pending | null {
  const opened = openSecret(request.cookies.get(COOKIE)?.value)
  if (!opened) return null
  try {
    const value = JSON.parse(opened) as Partial<Pending>
    if (typeof value.state !== 'string' || typeof value.verifier !== 'string' || typeof value.userId !== 'string' || typeof value.at !== 'number') return null
    return value as Pending
  } catch {
    return null
  }
}

/** GET /api/{provider}/callback: el regreso de Microsoft o Google con el código */
export async function finishConnect(request: NextRequest, provider: MailProvider): Promise<NextResponse> {
  const params = request.nextUrl.searchParams
  const pending = pendingOf(request)
  const session = await auth()
  const userId = session?.user?.id
  // Otra ventana, otro usuario, otro correo, o se tardó demasiado
  if (!pending || !userId || pending.userId !== userId || pending.provider !== provider || Date.now() - pending.at > MAX_AGE_S * 1000) {
    return back(request, provider, params.get('error') ? 'cancelado' : 'error')
  }
  if (params.get('state') !== pending.state) return back(request, provider, 'error', 'state')
  // No dio el permiso (tocó «Cancelar» o «No»)
  const denied = params.get('error')
  if (denied) return denied === 'access_denied' ? back(request, provider, 'cancelado') : back(request, provider, 'error', denied)
  const code = params.get('code')
  if (!code) return back(request, provider, 'error')

  const result = await exchangeCode(provider, code, redirectUriOf(request, provider), pending.verifier)
  if (!result.ok) {
    console.error(`Mail connect (${provider}) failed:`, result.error)
    return back(request, provider, result.error === 'not_configured' ? 'no-disponible' : 'error', result.error)
  }
  const { tokens } = result
  // Quitó la casilla de leer el correo, o Google no dio la llave para la app cerrada
  if (!tokens.canRead) return back(request, provider, 'sin-permiso')
  if (!tokens.refreshToken) return back(request, provider, 'error', 'no_refresh_token')
  try {
    const mailbox = await checkMailbox(provider, tokens.accessToken)
    if (!mailbox.ok) {
      console.error(`Mail connect (${provider}): mailbox not readable:`, mailbox.code)
      return back(request, provider, mailbox.reason, mailbox.code)
    }
    await saveConnection(userId, provider, { ...tokens, refreshToken: tokens.refreshToken }, mailbox.address)
  } catch (error) {
    console.error(`Mail connect (${provider}) could not be saved:`, error instanceof Error ? error.name : 'unknown')
    return back(request, provider, 'error', 'not_saved')
  }
  return back(request, provider, 'conectado')
}
