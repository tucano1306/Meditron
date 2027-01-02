// Lo del correo conectado que usan el servidor y la app: qué correos hay, cómo
// se ve una conexión y cómo volvió el chofer de Microsoft o Google
// (?correo=…&p=… en Configuración). Sin dependencias del servidor.

export type MailProvider = 'microsoft' | 'google'

export const MAIL_PROVIDERS: readonly MailProvider[] = ['microsoft', 'google']

export function isMailProvider(value: unknown): value is MailProvider {
  return value === 'microsoft' || value === 'google'
}

/** Cómo se llama cada correo en la pantalla */
export const PROVIDER_LABEL: Record<MailProvider, string> = {
  microsoft: 'Hotmail / Outlook',
  google: 'Gmail',
}

export interface MailConnectionView {
  provider: MailProvider
  address: string | null
  /** ok: se lee solo · reconnect: ya no se puede leer, hay que volver a conectarlo */
  status: 'ok' | 'reconnect'
  lastOkAt: string | null
  lastError: string | null
  /** Lo que respondió Microsoft o Google, para saber qué pasó */
  lastErrorCode: string | null
  connectedAt: string
}

/**
 * Cómo salió el permiso. sin-buzon: esa cuenta no tiene correo de Outlook (o
 * Gmail) · reconectar: se abrió desde el aviso de que dejó de leerse
 */
export type ConnectOutcome = 'conectado' | 'cancelado' | 'sin-permiso' | 'sin-buzon' | 'no-disponible' | 'error' | 'reconectar'

const OUTCOMES: readonly ConnectOutcome[] = ['conectado', 'cancelado', 'sin-permiso', 'sin-buzon', 'no-disponible', 'error', 'reconectar']

export interface MailReturn {
  outcome: ConnectOutcome
  provider: MailProvider
  /** Si falló: lo que respondió Microsoft o Google ("invalid_client"…) */
  code: string | null
}

const CODE = /^[A-Za-z0-9_.-]{1,60}$/

/** El código de un error para mostrarlo (solo letras, números y _ . -), o null */
export function safeCode(value: unknown): string | null {
  return typeof value === 'string' && CODE.test(value) ? value : null
}

/** Dónde vuelve el chofer después del permiso: Configuración, con cómo salió */
export function returnPath(outcome: ConnectOutcome, provider: MailProvider, code: string | null = null): string {
  const params = new URLSearchParams({ correo: outcome, p: provider })
  const shown = safeCode(code)
  if (shown) params.set('c', shown)
  return `/settings?${params.toString()}`
}

/** El regreso de Microsoft o Google en la dirección de Configuración ("?correo=conectado&p=microsoft") */
export function mailReturnOf(search: string): MailReturn | null {
  const params = new URLSearchParams(search)
  const outcome = params.get('correo') as ConnectOutcome | null
  const provider = params.get('p')
  if (!outcome || !OUTCOMES.includes(outcome) || !isMailProvider(provider)) return null
  return { outcome, provider, code: safeCode(params.get('c')) }
}
