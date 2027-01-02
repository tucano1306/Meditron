// Lee los correos conectados de los choferes (Hotmail/Outlook con Microsoft
// Graph, Gmail con la API de Gmail) y guarda como próximos los trabajos de LPC
// y Dignitary, con el mismo lector del buzón de Meditron (dispatch-sync.ts) y
// sus avisos al teléfono. Solo pide los correos que mandan esas compañías, en
// todas las carpetas (también el correo no deseado y la papelera: un trabajo o
// una cancelación cuentan aunque el chofer haya borrado el correo); solo los
// lee: no marca, mueve ni borra nada, y de los demás correos no se guarda
// nada. Cada correo se lee una vez (DispatchMail) y cada conexión como mucho
// una vez por minuto (lastRunAt hace de candado).
//
// Los trabajos de una conexión son siempre del chofer que la conectó. Si en su
// Gmail entran los correos que otros choferes reenvían a su dirección de
// Meditron ("+token"), esos no son suyos: los lee el buzón de Meditron y los
// pone en la cuenta de cada uno. Solo servidor.

import type { MailConnection } from '@prisma/client'
import { prisma } from './prisma'
import { DISPATCH_ADDRESSES, DISPATCH_SOURCES, sourceOf } from './dispatch-mail'
import { withDispatchTables } from './dispatch-schema'
import { inboxOf, isMissingTable, tokenFromAddresses } from './dispatch-store'
import { headerAddresses, mailKey, readRawMail, recordMail, saveJobMail, sendAlerts, type AlertsByUser, type RawMail } from './dispatch-sync'
import { reconnectAlert } from './job-alerts'
import { errorCodeOf, GMAIL_URL, GRAPH_URL, timedFetch, type MailProvider } from './mail-oauth'
import { accessOf, dropAccess, markReconnect, sameMailbox } from './mail-connection-store'
import { withMailConnectionTables } from './mail-connection-schema'

const DAY_MS = 24 * 3600 * 1000
/** Entre una lectura y la siguiente de la misma conexión */
const RUN_EVERY_MS = 60 * 1000
/** Al conectar se buscan los trabajos de los últimos días (los próximos ya asignados) */
const FIRST_LOOK_BACK_MS = 14 * DAY_MS
/** Nunca más atrás que esto, aunque lleve tiempo sin leerse */
const MAX_LOOK_BACK_MS = 30 * DAY_MS
/** Se vuelve a mirar un rato antes de la última lectura (correos que tardaron en llegar) */
const OVERLAP_MS = 2 * 3600 * 1000
/** Pasado esto no se empieza a bajar más (la función tiene 60 segundos) */
const BUDGET_MS = 30 * 1000
/** Correos que se bajan por conexión en cada lectura (los demás, en la siguiente) */
const MAX_MESSAGES = 60
/** Correos que se bajan a la vez */
const AT_ONCE = 4
const MAIL_TIMEOUT_MS = 15 * 1000
const MAX_MESSAGE_BYTES = 15 * 1024 * 1024
/** Los correos que ya estaban antes de conectar entran sin aviso al teléfono */
const NO_ALERT_BEFORE_MS = 10 * 60 * 1000
/** Conexiones que se leen a la vez */
const CONCURRENCY = 3

const DOMAINS = DISPATCH_SOURCES.flatMap(source => source.domains)

/** Microsoft o Google no dejaron leer (con su código HTTP) */
class ReadError extends Error {
  constructor(readonly status: number, readonly code: string) {
    super(`${status} ${code}`)
  }
}

function isAuthError(error: unknown): boolean {
  return error instanceof ReadError && (error.status === 401 || error.status === 403)
}

interface Candidate {
  /** El número del correo en ese buzón */
  id: string
  messageId: string | null
  /** Cuándo llegó (Gmail no lo dice hasta bajarlo) */
  receivedAt: Date | null
}

interface Fetched {
  raw: Buffer
  receivedAt: Date | null
}

async function getJson(url: string, token: string, ms?: number): Promise<Record<string, unknown>> {
  const res = await timedFetch(url, { headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' } }, ms)
  if (!res.ok) throw new ReadError(res.status, await errorCodeOf(res))
  return await res.json() as Record<string, unknown>
}

// ── Microsoft (Hotmail, Outlook, Live) ───────────────────────────────────────

interface GraphMessage {
  id?: string
  internetMessageId?: string | null
  receivedDateTime?: string | null
  from?: { emailAddress?: { address?: string | null } | null } | null
}

const GRAPH_FIELDS = 'id,internetMessageId,receivedDateTime,from'

/** La fecha como la pide el filtro de Graph (sin milisegundos) */
function graphDate(date: Date): string {
  return date.toISOString().replace(/\.\d{3}Z$/, 'Z')
}

async function graphList(token: string, folder: string, query: string, maxPages: number): Promise<GraphMessage[]> {
  const found: GraphMessage[] = []
  let url: string | null = `${GRAPH_URL}/me${folder}/messages?${query}&$select=${GRAPH_FIELDS}&$top=50`
  for (let page = 0; url && page < maxPages; page++) {
    const json = await getJson(url, token)
    if (Array.isArray(json.value)) found.push(...json.value as GraphMessage[])
    const next = json['@odata.nextLink']
    url = typeof next === 'string' && next.startsWith(`${GRAPH_URL}/`) ? next : null
  }
  return found
}

/**
 * Los correos de LPC y Dignitary desde `since`, en todas las carpetas. Se piden
 * por la dirección de cada compañía; el correo no deseado, también aparte (es
 * donde más caen), y, por si un día mandan desde otra dirección, se buscan por
 * su dominio. Cada uno se confirma aquí por el remitente y la fecha.
 */
async function microsoftCandidates(token: string, since: Date): Promise<Candidate[]> {
  const senders = DISPATCH_ADDRESSES.map(address => `from/emailAddress/address eq '${address}'`).join(' or ')
  const byAddress = `$filter=${encodeURIComponent(`receivedDateTime ge ${graphDate(since)} and (${senders})`)}`
  const [main, ...extra] = await Promise.allSettled([
    graphList(token, '', byAddress, 4),
    graphList(token, '/mailFolders/junkemail', byAddress, 2),
    ...DOMAINS.map(domain => graphList(token, '', `$search=${encodeURIComponent(`"from:${domain}"`)}`, 1)),
  ])
  // Las demás son un extra: si una falla, basta la primera. Y si Microsoft no
  // acepta ese filtro en un buzón (400), bastan las búsquedas por dominio
  if (main.status === 'rejected') {
    const notAccepted = main.reason instanceof ReadError && main.reason.status === 400
    if (!notAccepted || extra.every(result => result.status === 'rejected')) throw main.reason
  }
  const messages = [main, ...extra].flatMap(result => (result.status === 'fulfilled' ? result.value : []))
  const found = new Map<string, Candidate>()
  for (const message of messages) {
    if (!message?.id || found.has(message.id) || !sourceOf(message.from?.emailAddress?.address)) continue
    const receivedAt = message.receivedDateTime ? new Date(message.receivedDateTime) : null
    // El filtro va por segundos; la búsqueda por dominio, sin fecha
    if (!receivedAt || Number.isNaN(receivedAt.getTime()) || receivedAt.getTime() < since.getTime() - 1000) continue
    found.set(message.id, { id: message.id, messageId: message.internetMessageId || null, receivedAt })
  }
  return [...found.values()]
}

/** El correo completo (con la hoja del viaje en PDF), como llegó; null si es muy grande */
async function microsoftRaw(token: string, id: string): Promise<Fetched | null> {
  const res = await timedFetch(`${GRAPH_URL}/me/messages/${encodeURIComponent(id)}/$value`, { headers: { Authorization: `Bearer ${token}` } }, MAIL_TIMEOUT_MS)
  if (!res.ok) throw new ReadError(res.status, await errorCodeOf(res))
  if (Number(res.headers.get('content-length') ?? 0) > MAX_MESSAGE_BYTES) {
    await res.body?.cancel().catch(() => undefined)
    return null
  }
  const raw = Buffer.from(await res.arrayBuffer())
  return raw.length > MAX_MESSAGE_BYTES ? null : { raw, receivedAt: null }
}

// ── Google (Gmail) ───────────────────────────────────────────────────────────

/** Los correos de LPC y Dignitary desde `since`, también spam y papelera, del más viejo al más nuevo */
async function googleCandidates(token: string, since: Date): Promise<Candidate[]> {
  const q = `from:(${DOMAINS.join(' OR ')}) after:${Math.floor(since.getTime() / 1000)}`
  const ids: string[] = []
  let pageToken: string | null = null
  for (let page = 0; page < 3; page++) {
    const params = new URLSearchParams({ q, includeSpamTrash: 'true', maxResults: '100' })
    if (pageToken) params.set('pageToken', pageToken)
    const json = await getJson(`${GMAIL_URL}/users/me/messages?${params.toString()}`, token)
    for (const message of Array.isArray(json.messages) ? json.messages as { id?: unknown }[] : []) {
      if (typeof message?.id === 'string') ids.push(message.id)
    }
    pageToken = typeof json.nextPageToken === 'string' ? json.nextPageToken : null
    if (!pageToken) break
  }
  // Gmail los da del más nuevo al más viejo
  return [...new Set(ids)].reverse().map(id => ({ id, messageId: null, receivedAt: null }))
}

async function googleRaw(token: string, id: string): Promise<Fetched | null> {
  const json = await getJson(`${GMAIL_URL}/users/me/messages/${encodeURIComponent(id)}?format=raw`, token, MAIL_TIMEOUT_MS)
  if (Number(json.sizeEstimate ?? 0) > MAX_MESSAGE_BYTES || typeof json.raw !== 'string') return null
  const internal = Number(json.internalDate)
  return { raw: Buffer.from(json.raw, 'base64url'), receivedAt: Number.isFinite(internal) && internal > 0 ? new Date(internal) : null }
}

/** Los encabezados del correo crudo (hasta el primer renglón en blanco) */
function headersOf(raw: Buffer): Buffer {
  const ends = [raw.indexOf('\r\n\r\n'), raw.indexOf('\n\n')].filter(at => at >= 0)
  return ends.length > 0 ? raw.subarray(0, Math.min(...ends)) : raw
}

/**
 * Un correo que llegó a una dirección de Meditron ("+token"): lo reenvió un
 * chofer (quizá otro), y lo lee el buzón de Meditron para la cuenta de ese
 * chofer. Aquí no se toca, para no poner el trabajo de uno en la cuenta de otro
 */
function isForwarded(raw: Buffer): boolean {
  return tokenFromAddresses(headerAddresses(headersOf(raw))) !== null
}

// ── La lectura ───────────────────────────────────────────────────────────────

export interface ConnectionSyncResult {
  /** Cuántos trabajos se guardaron o cambiaron, por usuario */
  savedFor: Record<string, number>
  /** Cuántas conexiones se leyeron */
  checked: number
}

/** Desde cuándo buscar: un rato antes de la última lectura buena, o desde donde quedaron correos sin bajar (la primera vez, los últimos días) */
function sinceOf(row: MailConnection, now: Date): Date {
  if (!row.lastOkAt) return new Date(now.getTime() - FIRST_LOOK_BACK_MS)
  const from = Math.min(row.lastOkAt.getTime() - OVERLAP_MS, row.pendingSince?.getTime() ?? Number.POSITIVE_INFINITY)
  return new Date(Math.max(now.getTime() - MAX_LOOK_BACK_MS, from))
}

/** Toma el turno de leer esta conexión (nadie la leyó en el último minuto) */
async function claim(row: MailConnection, now: Date, force: boolean): Promise<boolean> {
  const due = force ? {} : { OR: [{ lastRunAt: null }, { lastRunAt: { lt: new Date(now.getTime() - RUN_EVERY_MS) } }] }
  const claimed = await prisma.mailConnection.updateMany({ where: { id: row.id, status: 'ok', ...due }, data: { lastRunAt: now } })
  return claimed.count > 0
}

interface Keyed extends Candidate {
  key: string
}

/** Un correo ya bajado y leído, listo para guardar (mail null: no es un trabajo suyo) */
interface Ready {
  candidate: Keyed
  arrived: Date | null
  mail: RawMail | null
  /** No se pudo bajar: se intenta otra vez en la próxima lectura */
  error?: unknown
}

async function download(provider: MailProvider, token: string, candidate: Keyed): Promise<Ready> {
  let fetched: Fetched | null
  try {
    fetched = provider === 'microsoft' ? await microsoftRaw(token, candidate.id) : await googleRaw(token, candidate.id)
  } catch (error) {
    return { candidate, arrived: candidate.receivedAt, mail: null, error }
  }
  const arrived = candidate.receivedAt ?? fetched?.receivedAt ?? null
  // Muy grande, o de la dirección de Meditron de un chofer: aquí no se lee
  if (!fetched || isForwarded(fetched.raw)) return { candidate, arrived, mail: null }
  try {
    const mail = await readRawMail(fetched.raw)
    // Gmail busca en el texto del remitente (también en su nombre): se confirma su dirección
    const ours = provider === 'microsoft' || sourceOf(mail.from) !== null
    return { candidate, arrived, mail: ours ? mail : null }
  } catch (error) {
    // Un correo que no se puede abrir: no se insiste
    console.error('Connected mail message could not be parsed:', describe(error))
    return { candidate, arrived, mail: null }
  }
}

interface Run {
  row: MailConnection
  alerts: AlertsByUser
  savedFor: Record<string, number>
}

async function store({ row, alerts, savedFor }: Run, { candidate, arrived, mail }: Ready): Promise<void> {
  const { userId } = row
  if (!mail) {
    await recordMail({ key: candidate.key, outcome: 'ignored', jobNumber: null, userId, receivedAt: arrived })
    return
  }
  // Lo que ya estaba en el correo antes de conectarlo entra sin sonar
  const alert = !arrived || arrived.getTime() >= row.createdAt.getTime() - NO_ALERT_BEFORE_MS
  const saved = await saveJobMail(userId, mail, { fallbackDate: arrived, savedFor, alerts: alert ? alerts : null, mailAt: arrived?.getTime() ?? null })
  await recordMail({ key: candidate.key, outcome: saved.outcome, jobNumber: saved.jobNumber, userId, receivedAt: saved.receivedAt })
}

/** Qué falló, para el registro (sin datos de la cuenta ni del correo) */
function describe(error: unknown): string {
  if (error instanceof ReadError) return error.message
  return error instanceof Error ? error.name : 'unknown'
}

/**
 * Baja y guarda los correos que faltan, del más viejo al más nuevo (el trabajo
 * antes que su cambio o su cancelación). Devuelve desde cuándo quedaron
 * correos sin leer: eran muchos, no alcanzó el tiempo o alguno falló (null:
 * ninguno)
 */
async function readPending(run: Run, token: string, pending: Keyed[], since: Date, deadline: number): Promise<Date | null> {
  const provider = run.row.provider as MailProvider
  let left: Date | null = null
  const leave = (candidate: Keyed) => {
    const at = candidate.receivedAt ?? since
    if (!left || at < left) left = at
  }
  for (let start = 0; start < pending.length; start += AT_ONCE) {
    if (start >= MAX_MESSAGES || Date.now() > deadline) {
      pending.slice(start).forEach(leave)
      break
    }
    const batch = await Promise.all(pending.slice(start, start + AT_ONCE).map(candidate => download(provider, token, candidate)))
    const denied = batch.find(item => isAuthError(item.error))
    if (denied) throw denied.error
    batch.sort((a, b) => (a.arrived?.getTime() ?? 0) - (b.arrived?.getTime() ?? 0))
    for (const item of batch) {
      try {
        if (item.error) throw item.error
        await store(run, item)
      } catch (error) {
        console.error('Error reading connected mail message:', describe(error))
        leave(item.candidate)
      }
    }
  }
  return left
}

const TRY_AGAIN = 'No se pudo leer tu correo: se intenta otra vez solo'

/** Le avisa al teléfono que hay que volver a conectar el correo (si falla, sale igual en la app) */
async function notifyReconnect(userId: string, provider: MailProvider): Promise<void> {
  await sendAlerts(new Map([[userId, [reconnectAlert(provider)]]]))
}

async function failed(row: MailConnection, error: unknown): Promise<void> {
  console.error(`Connected mail (${row.provider}) could not be read:`, describe(error))
  const provider = row.provider as MailProvider
  try {
    // Quitó el permiso de leer el correo: hay que volver a darlo. En Google un
    // 403 también puede ser el límite de uso o la configuración de la app
    if (error instanceof ReadError && error.status === 403 && (provider === 'microsoft' || /insufficient/i.test(error.code))) {
      if (await markReconnect(row, error.code)) await notifyReconnect(row.userId, provider)
      return
    }
    // Ese acceso dejó de servir: la próxima vez se pide otro
    if (error instanceof ReadError && error.status === 401) await dropAccess(row)
    await tryAgain(row, error instanceof ReadError ? error.code : describe(error))
  } catch (inner) {
    console.error('Error saving connected mail state:', describe(inner))
  }
}

async function tryAgain(row: MailConnection, code: string): Promise<void> {
  await prisma.mailConnection.updateMany({ where: sameMailbox(row), data: { lastError: TRY_AGAIN, lastErrorCode: code.slice(0, 60) } })
}

async function syncOne(claimed: MailConnection, now: Date, deadline: number, alerts: AlertsByUser, savedFor: Record<string, number>): Promise<void> {
  let row = claimed
  const provider = row.provider as MailProvider
  try {
    const access = await accessOf(row)
    if (!access.ok) {
      // Si el permiso ya no vale, accessOf ya lo dejó en «volver a conectar»
      if (!access.reconnect) await tryAgain(row, access.error)
      else if (access.changed) await notifyReconnect(row.userId, provider)
      return
    }
    row = access.row
    const since = sinceOf(row, now)
    const candidates = provider === 'microsoft' ? await microsoftCandidates(access.token, since) : await googleCandidates(access.token, since)
    let left: Date | null = null
    if (candidates.length > 0) {
      const inbox = await withDispatchTables(() => inboxOf(row.userId))
      // El mismo correo en dos carpetas, o que también llegó reenviado: una vez
      const byKey = new Map<string, Keyed>()
      for (const candidate of candidates) {
        const key = mailKey(candidate.messageId ?? `${provider}:${candidate.id}`, inbox.token)
        if (!byKey.has(key)) byKey.set(key, { ...candidate, key })
      }
      const done = await prisma.dispatchMail.findMany({ where: { key: { in: [...byKey.keys()] } }, select: { key: true } })
      for (const mail of done) byKey.delete(mail.key)
      const pending = [...byKey.values()].sort((a, b) => (a.receivedAt?.getTime() ?? 0) - (b.receivedAt?.getTime() ?? 0))
      left = await readPending({ row, alerts, savedFor }, access.token, pending, since, deadline)
    }
    await prisma.mailConnection.updateMany({ where: sameMailbox(row), data: { lastOkAt: now, pendingSince: left, lastError: null, lastErrorCode: null } })
  } catch (error) {
    await failed(row, error)
  }
}

/**
 * Lee los correos conectados que toca (cada uno como mucho una vez por
 * minuto, o siempre con `force`), de un usuario o de todos. Manda los avisos
 * al teléfono de lo que llegó.
 */
export async function syncMailConnections(options: { userId?: string; force?: boolean } = {}): Promise<ConnectionSyncResult> {
  const result: ConnectionSyncResult = { savedFor: {}, checked: 0 }
  const now = new Date()
  let rows: MailConnection[]
  try {
    rows = await withMailConnectionTables(() => prisma.mailConnection.findMany({
      where: { status: 'ok', ...(options.userId ? { userId: options.userId } : {}) },
      orderBy: { lastRunAt: { sort: 'asc', nulls: 'first' } },
    }))
  } catch (error) {
    if (isMissingTable(error)) return result
    throw error
  }
  if (rows.length === 0) return result
  const deadline = Date.now() + BUDGET_MS
  const alerts: AlertsByUser = new Map()
  const queue = [...rows]
  try {
    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, queue.length) }, async () => {
      for (let row = queue.shift(); row; row = queue.shift()) {
        if (Date.now() > deadline) return
        if (!await claim(row, now, options.force === true)) continue
        result.checked += 1
        await syncOne(row, now, deadline, alerts, result.savedFor)
      }
    }))
  } finally {
    // También si la lectura se cortó: esos correos ya quedaron leídos y no vuelven a avisar
    await sendAlerts(alerts)
  }
  return result
}
