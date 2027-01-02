// Lee el buzón de Meditron (IMAP) y guarda como trabajos próximos los correos
// de trabajos que cada chofer reenvió a su dirección (la del "+token"), y le
// avisa al teléfono del nuevo, el cancelado o el de otra hora (job-alerts). Una
// sola lectura para todos los usuarios, como mucho una vez por minuto (la fila
// DispatchSync hace de candado). Solo abre el buzón para leer: no marca, mueve
// ni borra nada, y solo descarga los correos que llegaron a una dirección de
// Meditron. Cada correo se lee una vez (DispatchMail). Solo servidor.

import { createHash } from 'node:crypto'
import { ImapFlow, type FetchMessageObject } from 'imapflow'
import { simpleParser, type AddressObject, type ParsedMail } from 'mailparser'
import { Prisma } from '@prisma/client'
import { prisma } from './prisma'
import { htmlToText, readDispatchMail, type DispatchReading } from './dispatch-mail'
import { withDispatchTables } from './dispatch-schema'
import { alertDetailsOf, cleanOldUpcoming, isLongPast, isMissingTable, mailboxConfig, saveDispatchJob, tokenFromAddresses, type SavedOutcome } from './dispatch-store'
import { alertKindOf, alertsToSend, jobAlert, type JobSnapshot } from './job-alerts'
import { sendPushToUser, type PushAlert } from './push'

const SYNC_ID = 'mailbox'
/** Entre una lectura y la siguiente */
const SYNC_EVERY_MS = 60 * 1000
/** La primera vez se buscan los correos de los últimos días */
const FIRST_LOOK_BACK_MS = 3 * 24 * 3600 * 1000
/** Para no pasarse del tiempo de la función */
const SYNC_BUDGET_MS = 35 * 1000
/** Correos que se descargan en cada lectura (los demás, en la siguiente) */
const MAX_MESSAGES = 40
/** Encabezados que se miran en cada carpeta (los más nuevos) */
const MAX_SCAN = 400
const MAX_MESSAGE_BYTES = 15 * 1024 * 1024
const MAX_PDF_BYTES = 4 * 1024 * 1024
const MAX_PDFS = 3

export type SyncResult =
  | { ran: false; reason: 'not_configured' | 'recent' | 'no_tables' }
  | { ran: true; ok: true; saved: number; savedFor: Record<string, number> }
  | { ran: true; ok: false; error: string }

/** Toma el turno de leer el buzón (nadie lo leyó en el último minuto) */
async function claimRun(now: Date, force: boolean): Promise<{ since: Date } | null> {
  const due = force ? {} : { OR: [{ lastRunAt: null }, { lastRunAt: { lt: new Date(now.getTime() - SYNC_EVERY_MS) } }] }
  const claimed = await prisma.dispatchSync.updateMany({ where: { id: SYNC_ID, ...due }, data: { lastRunAt: now } })
  if (claimed.count === 0) {
    // Ya hay fila: la leyó otro hace menos de un minuto
    if (await prisma.dispatchSync.count({ where: { id: SYNC_ID } }) > 0) return null
    try {
      await prisma.dispatchSync.create({ data: { id: SYNC_ID, lastRunAt: now } })
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') return null
      throw error
    }
  }
  const row = await prisma.dispatchSync.findUnique({ where: { id: SYNC_ID } })
  // Un día antes de la última lectura buena (la búsqueda de IMAP es por día)
  const from = row?.lastOkAt ? row.lastOkAt.getTime() : now.getTime() - FIRST_LOOK_BACK_MS
  return { since: new Date(from - 24 * 3600 * 1000) }
}

/** Qué falló, sin datos de la cuenta */
function describeError(error: unknown): string {
  const err = error as { authenticationFailed?: boolean; code?: string; responseText?: string; message?: string }
  if (err?.authenticationFailed || /auth|credentials|login/i.test(err?.responseText ?? '')) return 'No se pudo entrar al buzón: revisa el usuario y la contraseña de aplicación'
  if (err?.code === 'ETIMEDOUT' || err?.code === 'ECONNREFUSED' || err?.code === 'ENOTFOUND') return 'No se pudo conectar con el buzón'
  return 'Error al leer el buzón'
}

/** Huella del correo y la dirección a la que llegó (no se guarda el Message-ID) */
export function mailKey(messageId: string, token: string): string {
  return createHash('sha256').update(`${messageId}\n${token}`).digest('hex')
}

/** Las direcciones de un encabezado como texto ("Delivered-To: …") */
export function headerAddresses(headers: Buffer | undefined): string[] {
  if (!headers) return []
  // Encabezados doblados en varios renglones: se unen
  const text = headers.toString('utf8').replaceAll(/\r?\n[ \t]+/g, ' ')
  return text.split(/\r?\n/).filter(line => /^(?:delivered-to|x-original-to|x-forwarded-to|envelope-to|to|cc|resent-to)\s*:/i.test(line))
}

function firstAddress(value: AddressObject | AddressObject[] | undefined): string | null {
  const list = Array.isArray(value) ? value : value ? [value] : []
  for (const group of list) {
    for (const entry of group.value) if (entry.address) return entry.address
  }
  return null
}

async function pdfText(content: Buffer): Promise<string | null> {
  try {
    const { extractText, getDocumentProxy } = await import('unpdf')
    const pdf = await getDocumentProxy(new Uint8Array(content))
    const { text } = await extractText(pdf, { mergePages: true })
    return text
  } catch (error) {
    console.error('Error reading dispatch PDF:', error)
    return null
  }
}

/** El correo como lo lee dispatch-mail: remitente, asunto, cuerpo y los PDF */
async function readParsed(mail: ParsedMail): Promise<DispatchReading> {
  const pdfs = mail.attachments
    .filter(a => (a.contentType === 'application/pdf' || /\.pdf$/i.test(a.filename ?? '')) && a.content.length <= MAX_PDF_BYTES)
    .slice(0, MAX_PDFS)
  const pdfTexts = (await Promise.all(pdfs.map(a => pdfText(a.content)))).filter((text): text is string => Boolean(text))
  return readDispatchMail({
    from: firstAddress(mail.from),
    subject: mail.subject ?? '',
    text: mail.html ? htmlToText(mail.html) : mail.text ?? '',
    pdfTexts,
  })
}

/** Un correo ya leído: quién lo mandó, el trabajo que trae y su fecha */
export interface RawMail {
  from: string | null
  reading: DispatchReading
  date: Date | null
}

/** Lee el correo; si se reenvió como adjunto, el de adentro */
export async function readRawMail(source: Buffer): Promise<RawMail> {
  const mail = await simpleParser(source)
  const from = firstAddress(mail.from)
  const reading = await readParsed(mail)
  if (reading.ok) return { from, reading, date: mail.date ?? null }
  for (const attached of mail.attachments.filter(a => a.contentType === 'message/rfc822').slice(0, 2)) {
    const inner = await simpleParser(attached.content)
    const innerReading = await readParsed(inner)
    if (innerReading.ok) return { from, reading: innerReading, date: inner.date ?? mail.date ?? null }
  }
  return { from, reading, date: mail.date ?? null }
}

interface Candidate {
  path: string
  uid: number
  key: string
  token: string
  internalDate: Date | null
  size: number
}

/**
 * Los correos de una carpeta que llegaron a una dirección de Meditron. Se
 * busca por fecha y se filtra por la dirección (no por el asunto: Gmail busca
 * palabras enteras y un "Cancelled" o un "Conf#123" se perderían).
 */
async function candidatesIn(client: ImapFlow, path: string, since: Date): Promise<Candidate[]> {
  const box = await client.mailboxOpen(path, { readOnly: true })
  const uids = await client.search({ since }, { uid: true })
  if (!uids || uids.length === 0) return []
  const recent = uids.slice(-MAX_SCAN)
  const found: Candidate[] = []
  const messages: FetchMessageObject[] = await client.fetchAll(recent, {
    uid: true,
    envelope: true,
    internalDate: true,
    size: true,
    headers: ['delivered-to', 'x-original-to', 'x-forwarded-to', 'envelope-to', 'to', 'cc', 'resent-to'],
  }, { uid: true })
  for (const message of messages) {
    const token = tokenFromAddresses(headerAddresses(message.headers))
    if (!token) continue
    // Sin Message-ID: el número del correo en esa carpeta
    const messageId = message.envelope?.messageId ?? `${path}:${String(box.uidValidity)}:${message.uid}`
    found.push({
      path,
      uid: message.uid,
      key: mailKey(messageId, token),
      token,
      internalDate: message.internalDate ? new Date(message.internalDate) : null,
      size: message.size ?? 0,
    })
  }
  return found
}

/** Carpetas donde buscar: todo el correo (o la bandeja de entrada) y el spam */
async function foldersOf(client: ImapFlow): Promise<string[]> {
  const list = await client.list()
  const all = list.find(box => box.specialUse === '\\All')?.path
  const junk = list.find(box => box.specialUse === '\\Junk')?.path
  return [all ?? 'INBOX', ...(junk ? [junk] : [])]
}

/** Los avisos de cada usuario que salen de esta lectura del buzón */
export type AlertsByUser = Map<string, PushAlert[]>

/**
 * Guarda el aviso del trabajo que acaba de guardarse, si hay que darlo. Del
 * mismo trabajo vale el último (nuevo y luego otra hora: sigue siendo nuevo).
 * Un error aquí no frena la lectura.
 */
async function collectAlert(userId: string, jobNumber: string, before: JobSnapshot | null, outcome: SavedOutcome, alerts: AlertsByUser, mailAt: number | null): Promise<void> {
  try {
    const after = await prisma.upcomingJob.findUnique({ where: { userId_jobNumber: { userId, jobNumber } } })
    const kind = alertKindOf(before, after, outcome)
    const now = Date.now()
    // Uno que ya pasó (un correo que se leyó días después) no suena: ya no sale en Próximos
    if (!kind || !after || isLongPast(after.pickupAt, now)) return
    const list = alerts.get(userId) ?? []
    // Su compañía y lo que te toca, para el aviso y el pantallazo; si es nuevo,
    // también si es un cliente que ya llevaste (sus estrellas y su propina)
    const details = await alertDetailsOf(userId, after, kind === 'job')
    let alert = { ...jobAlert(kind, after, now, kind === 'time' ? before?.pickupAt ?? null : null, details), mailAt }
    const index = list.findIndex(earlier => earlier.tag === alert.tag)
    if (index >= 0 && list[index].kind === 'job' && kind === 'time') {
      alert = { ...jobAlert('job', after, now, null, await alertDetailsOf(userId, after, true)), mailAt }
    }
    if (index < 0) list.push(alert)
    else list[index] = alert
    alerts.set(userId, list)
  } catch (error) {
    console.error('Error preparing job alert:', error)
  }
}

/** Manda al teléfono los avisos de esta lectura (si falla uno, la lectura sigue igual) */
export async function sendAlerts(alerts: AlertsByUser): Promise<void> {
  await Promise.all([...alerts].map(async ([userId, list]) => {
    for (const alert of alertsToSend(list)) {
      await sendPushToUser(userId, alert).catch(error => console.error('Error sending job alert:', error))
    }
  }))
}

export interface JobMailOptions {
  /** La fecha del correo si no trae la suya */
  fallbackDate: Date | null
  /** Cuántos trabajos se guardaron o cambiaron, por usuario */
  savedFor: Record<string, number>
  /** Dónde juntar el aviso al teléfono (null: sin aviso) */
  alerts: AlertsByUser | null
  /** Cuándo llegó el correo al buzón (para el recorrido del aviso) */
  mailAt: number | null
}

export interface JobMailResult {
  /** Lo que se anota del correo: una cancelación siempre queda anotada, aunque su trabajo no se conozca todavía */
  outcome: SavedOutcome
  jobNumber: string | null
  receivedAt: Date
}

/**
 * Guarda el trabajo de un correo ya leído (readRawMail) como próximo del
 * usuario, con su aviso si hay que darlo. Lo usan el buzón de Meditron y los
 * correos conectados (mail-connection-sync.ts).
 */
export async function saveJobMail(userId: string, { reading, date }: Pick<RawMail, 'reading' | 'date'>, options: JobMailOptions): Promise<JobMailResult> {
  const receivedAt = date ?? options.fallbackDate ?? new Date()
  if (!reading.ok) return { outcome: 'ignored', jobNumber: null, receivedAt }
  const { jobNumber } = reading.job
  const { outcome, before } = await saveDispatchJob(userId, reading.job, receivedAt)
  if (outcome !== 'ignored') {
    options.savedFor[userId] = (options.savedFor[userId] ?? 0) + 1
    if (options.alerts) await collectAlert(userId, jobNumber, before, outcome, options.alerts, options.mailAt)
  }
  return { outcome: reading.job.kind === 'cancel' ? 'cancel' : outcome, jobNumber, receivedAt }
}

/** Anota que ese correo ya se leyó (si el otro camino lo anotó al mismo tiempo, vale igual) */
export async function recordMail(data: { key: string; outcome: string; jobNumber: string | null; userId: string; receivedAt: Date | null }): Promise<void> {
  try {
    await prisma.dispatchMail.create({ data })
  } catch (error) {
    if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')) throw error
  }
}

async function processCandidate(client: ImapFlow, candidate: Candidate, userId: string, savedFor: Record<string, number>, alerts: AlertsByUser): Promise<void> {
  if (candidate.size > MAX_MESSAGE_BYTES) {
    await recordMail({ key: candidate.key, outcome: 'ignored', jobNumber: null, userId, receivedAt: candidate.internalDate })
    return
  }
  const message = await client.fetchOne(String(candidate.uid), { source: true }, { uid: true })
  if (!message || !message.source) return
  const saved = await saveJobMail(userId, await readRawMail(message.source), { fallbackDate: candidate.internalDate, savedFor, alerts, mailAt: candidate.internalDate?.getTime() ?? null })
  await recordMail({ key: candidate.key, outcome: saved.outcome, jobNumber: saved.jobNumber, userId, receivedAt: saved.receivedAt })
}

/**
 * Lee el buzón si toca (o siempre con `force`). Devuelve cuántos trabajos se
 * guardaron o cambiaron, por usuario.
 */
export async function syncDispatchMailbox(options: { force?: boolean } = {}): Promise<SyncResult> {
  const config = mailboxConfig()
  if (!config) return { ran: false, reason: 'not_configured' }
  const now = new Date()
  let claim: { since: Date } | null
  try {
    claim = await withDispatchTables(async () => {
      // La columna más nueva primero: si a la base le falta algo, se pone al día
      // antes de leer (si no, el correo de un trabajo fallaría al guardarse)
      await prisma.dispatchInbox.findFirst({ select: { autoStartSince: true, autoStartOffAt: true } })
      return claimRun(now, options.force === true)
    })
  } catch (error) {
    if (isMissingTable(error)) return { ran: false, reason: 'no_tables' }
    throw error
  }
  if (!claim) return { ran: false, reason: 'recent' }

  const client = new ImapFlow({
    host: config.host,
    port: config.port,
    secure: config.port === 993,
    auth: { user: config.user, pass: config.password },
    logger: false,
    disableAutoIdle: true,
    connectionTimeout: 15_000,
    greetingTimeout: 10_000,
    socketTimeout: 30_000,
  })
  // Sin esto un error del socket después de conectar tumba el proceso
  client.on('error', error => console.error('Dispatch mailbox error:', describeError(error)))
  const savedFor: Record<string, number> = {}
  const alerts: AlertsByUser = new Map()
  try {
    await client.connect()
    const started = Date.now()
    let budget = MAX_MESSAGES
    // Si quedan correos por leer, la próxima lectura busca desde la misma fecha
    let complete = true
    const found: Candidate[] = []
    for (const folder of await foldersOf(client)) found.push(...await candidatesIn(client, folder, claim.since))
    // Solo los de una dirección que alguien pidió (un "+token" de nadie no se descarga)
    const owners = found.length === 0
      ? new Map<string, string>()
      : new Map((await prisma.dispatchInbox.findMany({ where: { token: { in: [...new Set(found.map(c => c.token))] } }, select: { token: true, userId: true } })).map(row => [row.token, row.userId]))
    const candidates = found.filter(c => owners.has(c.token))
    // Por orden de llegada aunque estén en carpetas distintas: el trabajo (quizá
    // en el spam) antes que su cambio o su cancelación
    candidates.sort((a, b) => (a.internalDate?.getTime() ?? 0) - (b.internalDate?.getTime() ?? 0))
    const done = candidates.length === 0
      ? new Set<string>()
      : new Set((await prisma.dispatchMail.findMany({ where: { key: { in: candidates.map(c => c.key) } }, select: { key: true } })).map(row => row.key))
    for (const candidate of candidates) {
      if (done.has(candidate.key)) continue
      if (budget <= 0 || Date.now() - started > SYNC_BUDGET_MS) {
        complete = false
        break
      }
      budget -= 1
      done.add(candidate.key)
      try {
        const open = client.mailbox
        if (!open || open.path !== candidate.path) await client.mailboxOpen(candidate.path, { readOnly: true })
        await processCandidate(client, candidate, owners.get(candidate.token) as string, savedFor, alerts)
      } catch (error) {
        // Ese correo se intenta otra vez en la próxima lectura
        console.error('Error reading dispatch mail:', error)
      }
    }
    await client.logout().catch(() => client.close())
    await prisma.dispatchSync.update({ where: { id: SYNC_ID }, data: complete ? { lastOkAt: now, lastError: null } : { lastError: null } })
    await cleanOld()
    const saved = Object.values(savedFor).reduce((sum, n) => sum + n, 0)
    return { ran: true, ok: true, saved, savedFor }
  } catch (error) {
    client.close()
    const message = describeError(error)
    console.error('Dispatch mailbox sync failed:', message)
    await prisma.dispatchSync.update({ where: { id: SYNC_ID }, data: { lastError: message } }).catch(() => undefined)
    return { ran: true, ok: false, error: message }
  } finally {
    // También si la lectura se cortó: esos correos ya quedaron leídos y no vuelven a avisar
    await sendAlerts(alerts)
  }
}

/** Lo que ya no sirve: correos leídos hace más de 60 días y próximos viejos */
async function cleanOld(): Promise<void> {
  try {
    await prisma.dispatchMail.deleteMany({ where: { createdAt: { lt: new Date(Date.now() - 60 * 24 * 3600 * 1000) } } })
    await cleanOldUpcoming()
  } catch (error) {
    console.error('Error cleaning dispatch data:', error)
  }
}

/** Estado del buzón para la pantalla de configuración */
export async function mailboxStatus(): Promise<{ configured: boolean; lastOkAt: string | null; lastError: string | null }> {
  const configured = mailboxConfig() !== null
  const row = await prisma.dispatchSync.findUnique({ where: { id: SYNC_ID } }).catch(() => null)
  return { configured, lastOkAt: row?.lastOkAt?.toISOString() ?? null, lastError: row?.lastError ?? null }
}
