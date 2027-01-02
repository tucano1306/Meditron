// Los correos conectados de cada chofer (Hotmail/Outlook o Gmail): guardar el
// permiso que dio, mostrar cómo está, quitarlo y sacar el acceso para leer.
// Las llaves se guardan cifradas (secret-box.ts) y nunca salen del servidor.
// Todo se busca con el userId de la sesión. Solo servidor.

import type { MailConnection } from '@prisma/client'
import { prisma } from './prisma'
import { openSecret, sealSecret } from './secret-box'
import { refreshAccess, timedFetch, type MailProvider, type TokenSet } from './mail-oauth'
import { withMailConnectionTables } from './mail-connection-schema'
import { safeCode, type MailConnectionView } from './mail-connect-shared'

export type { MailConnectionView } from './mail-connect-shared'

/** Lo que pasó, para la pantalla (sin datos de la cuenta) */
export const RECONNECT_ERROR: Record<MailProvider, string> = {
  microsoft: 'Microsoft pide que vuelvas a dar permiso',
  google: 'Google pide que vuelvas a dar permiso',
}

/** Si lleva este tiempo fallando, el chofer tiene que saberlo */
const STUCK_MS = 6 * 3600 * 1000

/** Le quitaron el permiso, o lleva horas fallando: volver a conectarlo suele arreglarlo */
function needsReconnect(row: MailConnection): boolean {
  if (row.status === 'reconnect') return true
  return row.lastError !== null && (row.lastOkAt ?? row.createdAt).getTime() < Date.now() - STUCK_MS
}

export function viewOf(row: MailConnection): MailConnectionView {
  return {
    provider: row.provider as MailProvider,
    address: row.address,
    status: needsReconnect(row) ? 'reconnect' : 'ok',
    lastOkAt: row.lastOkAt?.toISOString() ?? null,
    lastError: row.lastError,
    lastErrorCode: safeCode(row.lastErrorCode),
    connectedAt: row.createdAt.toISOString(),
  }
}

/** Los correos conectados del usuario */
export async function connectionsOf(userId: string): Promise<MailConnectionView[]> {
  const rows = await withMailConnectionTables(() => prisma.mailConnection.findMany({ where: { userId }, orderBy: { createdAt: 'asc' } }))
  return rows.map(viewOf)
}

/**
 * Guarda el permiso que acaba de dar. Si ya estaba conectado (volvió a dar
 * permiso), se renuevan las llaves; si es otro correo, se empieza a leer de
 * nuevo desde el principio.
 */
export async function saveConnection(userId: string, provider: MailProvider, tokens: TokenSet & { refreshToken: string }, address: string | null): Promise<void> {
  const sealed = {
    refreshToken: sealSecret(tokens.refreshToken),
    accessToken: sealSecret(tokens.accessToken),
    accessExpiresAt: tokens.expiresAt,
    status: 'ok',
    lastError: null,
    lastErrorCode: null,
    lastRunAt: null,
  }
  await withMailConnectionTables(async () => {
    const current = await prisma.mailConnection.findUnique({ where: { userId_provider: { userId, provider } }, select: { id: true, address: true } })
    if (current) {
      // Otro correo (o no se sabe si es el mismo): se busca desde el principio; lo ya leído no se repite
      const unchanged = address !== null && address === current.address
      await prisma.mailConnection.update({
        where: { id: current.id },
        data: { ...sealed, address, ...(unchanged ? {} : { lastOkAt: null, pendingSince: null, createdAt: new Date() }) },
      })
      return
    }
    await prisma.mailConnection.create({ data: { ...sealed, userId, provider, address } })
  })
}

/** Quita el correo conectado (y, en Google, también el permiso). true si había uno */
export async function removeConnection(userId: string, provider: MailProvider): Promise<boolean> {
  const row = await withMailConnectionTables(() => prisma.mailConnection.findUnique({ where: { userId_provider: { userId, provider } } }))
  if (!row) return false
  await prisma.mailConnection.deleteMany({ where: { id: row.id, userId } })
  if (provider === 'google') {
    // Que la llave deje de servir también en Google (si falla, ya no está guardada aquí)
    const token = openSecret(row.refreshToken)
    if (token) {
      await timedFetch('https://oauth2.googleapis.com/revoke', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ token }).toString(),
      }, 8000).catch(() => undefined)
    }
  }
  return true
}

export type AccessResult =
  /** `row`: la conexión con sus llaves de ahora (Microsoft las cambia al renovar) */
  | { ok: true; token: string; row: MailConnection }
  /** reconnect: hay que volver a dar permiso; `changed`: se supo justo ahora */
  | { ok: false; reconnect: true; changed: boolean; error: string }
  | { ok: false; reconnect: false; error: string }

/** Margen: un acceso que vence en menos de esto se renueva antes */
const EARLY_MS = 3 * 60 * 1000

/**
 * El acceso para leer ahora: el guardado si todavía sirve; si no, uno nuevo con
 * la llave. Si el permiso ya no vale, la conexión queda «volver a conectar».
 */
export async function accessOf(row: MailConnection): Promise<AccessResult> {
  if (row.accessToken && row.accessExpiresAt && row.accessExpiresAt.getTime() > Date.now() + EARLY_MS) {
    const token = openSecret(row.accessToken)
    if (token) return { ok: true, token, row }
  }
  const refreshToken = openSecret(row.refreshToken)
  if (!refreshToken) return needsPermission(row, 'unreadable')
  const result = await refreshAccess(row.provider as MailProvider, refreshToken)
  if (!result.ok) {
    if (result.reconnect) return needsPermission(row, result.error)
    return { ok: false, reconnect: false, error: result.error }
  }
  const { tokens } = result
  const keys = {
    accessToken: sealSecret(tokens.accessToken),
    accessExpiresAt: tokens.expiresAt,
    // Microsoft da una llave nueva cada vez: la vieja se reemplaza
    ...(tokens.refreshToken ? { refreshToken: sealSecret(tokens.refreshToken) } : {}),
  }
  await prisma.mailConnection.updateMany({ where: sameKeys(row), data: keys })
  return { ok: true, token: tokens.accessToken, row: { ...row, ...keys } }
}

async function needsPermission(row: MailConnection, error: string): Promise<AccessResult> {
  return { ok: false, reconnect: true, changed: await markReconnect(row, error), error }
}

/** La conexión con las mismas llaves: si mientras tanto volvió a conectar, las nuevas no se tocan */
const sameKeys = (row: Pick<MailConnection, 'id' | 'refreshToken'>) => ({ id: row.id, refreshToken: row.refreshToken })

/** La conexión con el mismo correo: si mientras tanto conectó otro, lo leído del de antes no cuenta para ese */
export const sameMailbox = (row: Pick<MailConnection, 'id' | 'createdAt'>) => ({ id: row.id, createdAt: row.createdAt })

/** El permiso ya no vale: el chofer tiene que volver a darlo. true si se supo justo ahora (para avisarle una vez) */
export async function markReconnect(row: Pick<MailConnection, 'id' | 'provider' | 'refreshToken'>, error: string): Promise<boolean> {
  const marked = await prisma.mailConnection.updateMany({
    where: { ...sameKeys(row), status: 'ok' },
    data: { status: 'reconnect', lastError: RECONNECT_ERROR[row.provider as MailProvider], lastErrorCode: error.slice(0, 60), accessToken: null, accessExpiresAt: null },
  })
  return marked.count > 0
}

/** El acceso guardado dejó de servir antes de tiempo: la próxima vez se pide otro */
export async function dropAccess(row: Pick<MailConnection, 'id' | 'refreshToken'>): Promise<void> {
  await prisma.mailConnection.updateMany({ where: sameKeys(row), data: { accessToken: null, accessExpiresAt: null } })
}

/** Los correos conectados que Meditron ya no puede leer: para decírselo al chofer en Próximos */
export async function downConnections(userId: string): Promise<MailProvider[]> {
  return (await connectionsOf(userId)).filter(connection => connection.status === 'reconnect').map(connection => connection.provider)
}
