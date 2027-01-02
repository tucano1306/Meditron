// El permiso para leer el correo del chofer: Microsoft (Hotmail, Outlook, Live)
// y Google (Gmail), con OAuth. El chofer entra a su cuenta en la página de
// Microsoft o Google y le da permiso a Meditron; Meditron nunca ve su
// contraseña. Aquí se arma el enlace al permiso, se cambia el código del
// regreso por las llaves y se renuevan. Las claves de la app van en Vercel:
// MICROSOFT_CLIENT_ID y MICROSOFT_CLIENT_SECRET, GOOGLE_CLIENT_ID y
// GOOGLE_CLIENT_SECRET. Solo servidor.

import { createHash, randomBytes } from 'node:crypto'
import type { MailProvider } from './mail-connect-shared'

export { isMailProvider, MAIL_PROVIDERS, type MailProvider } from './mail-connect-shared'

export const GRAPH_URL = 'https://graph.microsoft.com/v1.0'
export const GMAIL_URL = 'https://gmail.googleapis.com/gmail/v1'

/** Lo que se pide: leer el correo (nada de mandar, mover ni borrar) */
const SCOPES: Record<MailProvider, string> = {
  microsoft: 'offline_access User.Read Mail.Read',
  google: 'https://www.googleapis.com/auth/gmail.readonly',
}

/** Sin esto no se puede leer el correo (el chofer puede quitar la casilla en Google) */
const READ_SCOPE: Record<MailProvider, RegExp> = {
  microsoft: /(?:^|[\s/])Mail\.Read(?:\s|$)/i,
  google: /(?:^|\s)https:\/\/www\.googleapis\.com\/auth\/gmail\.readonly(?:\s|$)/,
}

interface ProviderConfig {
  clientId: string
  clientSecret: string
  authorizeUrl: string
  tokenUrl: string
}

/** Cuentas personales de Microsoft (así se registró Meditron); otra con MICROSOFT_TENANT_ID */
function microsoftTenant(): string {
  const tenant = process.env.MICROSOFT_TENANT_ID?.trim()
  return tenant && /^[A-Za-z0-9.-]+$/.test(tenant) ? tenant : 'consumers'
}

function providerConfig(provider: MailProvider): ProviderConfig | null {
  if (provider === 'microsoft') {
    const clientId = process.env.MICROSOFT_CLIENT_ID?.trim()
    const clientSecret = process.env.MICROSOFT_CLIENT_SECRET?.trim()
    if (!clientId || !clientSecret) return null
    const base = `https://login.microsoftonline.com/${microsoftTenant()}/oauth2/v2.0`
    return { clientId, clientSecret, authorizeUrl: `${base}/authorize`, tokenUrl: `${base}/token` }
  }
  const clientId = process.env.GOOGLE_CLIENT_ID?.trim()
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim()
  if (!clientId || !clientSecret) return null
  return { clientId, clientSecret, authorizeUrl: 'https://accounts.google.com/o/oauth2/v2/auth', tokenUrl: 'https://oauth2.googleapis.com/token' }
}

/** Qué correos se pueden conectar (los que tienen sus claves en el servidor) */
export function configuredProviders(): Record<MailProvider, boolean> {
  return { microsoft: providerConfig('microsoft') !== null, google: providerConfig('google') !== null }
}

// ── El enlace al permiso (con PKCE) ──────────────────────────────────────────

/** Texto al azar para el state y el verificador de PKCE */
export function randomToken(): string {
  return randomBytes(32).toString('base64url')
}

function challengeOf(verifier: string): string {
  return createHash('sha256').update(verifier).digest('base64url')
}

/** La página de Microsoft o Google donde el chofer da el permiso */
export function authorizeUrlOf(provider: MailProvider, options: { redirectUri: string; state: string; verifier: string }): string | null {
  const config = providerConfig(provider)
  if (!config) return null
  const params = new URLSearchParams({
    client_id: config.clientId,
    response_type: 'code',
    redirect_uri: options.redirectUri,
    scope: SCOPES[provider],
    state: options.state,
    code_challenge: challengeOf(options.verifier),
    code_challenge_method: 'S256',
  })
  if (provider === 'microsoft') {
    params.set('response_mode', 'query')
    // Que elija la cuenta donde le llegan los trabajos (puede tener varias)
    params.set('prompt', 'select_account')
  } else {
    // Para que Google dé la llave que sirve con la app cerrada
    params.set('access_type', 'offline')
    params.set('prompt', 'consent select_account')
  }
  return `${config.authorizeUrl}?${params.toString()}`
}

// ── Las llaves ───────────────────────────────────────────────────────────────

export interface TokenSet {
  accessToken: string
  /** Microsoft manda una nueva cada vez; Google solo al dar el permiso */
  refreshToken: string | null
  expiresAt: Date
  /** ¿Dio permiso para leer el correo? */
  canRead: boolean
}

export type TokenResult =
  | { ok: true; tokens: TokenSet }
  /** reconnect: el permiso ya no sirve (lo quitó, venció o cambió la contraseña) */
  | { ok: false; reconnect: boolean; error: string }

const TIMEOUT_MS = 15_000

/** fetch con tiempo límite */
export function timedFetch(url: string, init: RequestInit = {}, ms = TIMEOUT_MS): Promise<Response> {
  return fetch(url, { ...init, signal: AbortSignal.timeout(ms), cache: 'no-store' })
}

async function tokenRequest(provider: MailProvider, body: Record<string, string>): Promise<TokenResult> {
  const config = providerConfig(provider)
  if (!config) return { ok: false, reconnect: false, error: 'not_configured' }
  let res: Response
  try {
    res = await timedFetch(config.tokenUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: new URLSearchParams({ client_id: config.clientId, client_secret: config.clientSecret, ...body }).toString(),
    })
  } catch {
    return { ok: false, reconnect: false, error: 'network' }
  }
  const json = await res.json().catch(() => null) as Record<string, unknown> | null
  if (!res.ok || !json || typeof json.access_token !== 'string') {
    const code = typeof json?.error === 'string' ? json.error : `http_${res.status}`
    // El permiso ya no vale: hay que volver a darlo
    return { ok: false, reconnect: code === 'invalid_grant' || code === 'interaction_required' || code === 'consent_required', error: code }
  }
  const seconds = typeof json.expires_in === 'number' ? json.expires_in : Number(json.expires_in) || 3600
  const scope = typeof json.scope === 'string' ? json.scope : ''
  return {
    ok: true,
    tokens: {
      accessToken: json.access_token,
      refreshToken: typeof json.refresh_token === 'string' && json.refresh_token ? json.refresh_token : null,
      expiresAt: new Date(Date.now() + Math.max(60, seconds) * 1000),
      // Sin la lista, se asume que dio lo que se pidió (si no, leer falla y lo dice)
      canRead: scope === '' || READ_SCOPE[provider].test(scope),
    },
  }
}

/** El código del regreso por las llaves */
export function exchangeCode(provider: MailProvider, code: string, redirectUri: string, verifier: string): Promise<TokenResult> {
  return tokenRequest(provider, { grant_type: 'authorization_code', code, redirect_uri: redirectUri, code_verifier: verifier, ...(provider === 'microsoft' ? { scope: SCOPES.microsoft } : {}) })
}

/** Un acceso nuevo con la llave guardada */
export function refreshAccess(provider: MailProvider, refreshToken: string): Promise<TokenResult> {
  return tokenRequest(provider, { grant_type: 'refresh_token', refresh_token: refreshToken, ...(provider === 'microsoft' ? { scope: SCOPES.microsoft } : {}) })
}

// ── El buzón ─────────────────────────────────────────────────────────────────

/** El código del error que mandan Microsoft o Google (sin el mensaje, que puede traer datos) */
export async function errorCodeOf(res: Response): Promise<string> {
  const json = await res.json().catch(() => null) as { error?: { code?: unknown; status?: unknown; errors?: { reason?: unknown }[] } } | null
  const reason = json?.error?.errors?.[0]?.reason
  const code = typeof reason === 'string' ? reason : json?.error?.status ?? json?.error?.code
  return typeof code === 'string' && code ? code.slice(0, 60) : `http_${res.status}`
}

export type MailboxCheck =
  | { ok: true; address: string | null }
  /** sin-buzon: esa cuenta no tiene correo · sin-permiso: no dejó leerlo · error: otra cosa */
  | { ok: false; reason: 'sin-buzon' | 'sin-permiso' | 'error'; code: string }

function addressOf(value: unknown): string | null {
  return typeof value === 'string' && value.includes('@') ? value.trim().toLowerCase().slice(0, 200) : null
}

/**
 * ¿Se puede leer el correo de la cuenta que dio el permiso, y cuál es? Una
 * cuenta de Microsoft puede no tener buzón (se crea con cualquier correo): se
 * dice al conectar, para que elija la otra. Si el servicio está ocupado se da
 * por buena: la lectura lo intenta otra vez.
 */
export async function checkMailbox(provider: MailProvider, accessToken: string): Promise<MailboxCheck> {
  const headers = { Authorization: `Bearer ${accessToken}`, Accept: 'application/json' }
  const get = (url: string) => timedFetch(url, { headers }).catch(() => null)
  if (provider === 'google') {
    const res = await get(`${GMAIL_URL}/users/me/profile`)
    if (!res || res.status === 429 || res.status >= 500) return { ok: true, address: null }
    if (res.ok) {
      const json = await res.json().catch(() => null) as { emailAddress?: unknown } | null
      return { ok: true, address: addressOf(json?.emailAddress) }
    }
    const code = await errorCodeOf(res)
    if (res.status === 403 && /insufficient/i.test(code)) return { ok: false, reason: 'sin-permiso', code }
    if (/failed_?precondition/i.test(code)) return { ok: false, reason: 'sin-buzon', code }
    return { ok: false, reason: 'error', code }
  }
  const [me, inbox] = await Promise.all([
    get(`${GRAPH_URL}/me?$select=mail,userPrincipalName`),
    get(`${GRAPH_URL}/me/mailFolders/inbox?$select=id`),
  ])
  const account = me?.ok ? await me.json().catch(() => null) as { mail?: unknown; userPrincipalName?: unknown } | null : null
  const address = addressOf(account?.mail) ?? addressOf(account?.userPrincipalName)
  if (!inbox || inbox.ok || inbox.status === 429 || inbox.status >= 500) return { ok: true, address }
  const code = await errorCodeOf(inbox)
  if (inbox.status === 403) return { ok: false, reason: 'sin-permiso', code }
  // Sin buzón, Microsoft responde «no encontrado» o «no autorizado» sin decir más
  if (inbox.status === 404 || /mailbox/i.test(code) || (inbox.status === 401 && !/token/i.test(code))) return { ok: false, reason: 'sin-buzon', code }
  return { ok: false, reason: 'error', code }
}
