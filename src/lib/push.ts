// Avisos al teléfono (Web Push): los teléfonos de cada usuario que los pidieron
// y el envío. El aviso va cifrado para ese teléfono: el servicio de avisos del
// navegador (Google en Android) lo entrega sin poder leerlo. Solo servidor.

import webpush, { WebPushError } from 'web-push'
import { Prisma } from '@prisma/client'
import { prisma } from './prisma'
import { withPushTables } from './push-schema'

/**
 * El trabajo como lo muestra el pantallazo de la app abierta
 * (src/components/dispatch/JobAlertScreen.tsx). Sin pasajero ni calle con número.
 */
export interface AlertCard {
  /** El número del trabajo (null en un resumen o en la prueba) */
  number: string | null
  /** Los números de un resumen */
  numbers?: string[]
  /** La compañía del trabajo: solo la suya */
  company: string | null
  /** En grande: lo que te toca ("$94.50"), la hora del vehículo ("$30.00/h") o el Flat Rate */
  amount: string | null
  /** "Te toca", "Por hora" o "Flat Rate" */
  amountLabel: string | null
  /** Debajo: "Flat Rate $135.00" */
  amountNote: string | null
  when: string | null
  /** La hora de antes, si cambió */
  before?: string | null
  vehicle: string | null
  from: string | null
  to: string | null
  /**
   * Un trabajo nuevo de un cliente que ya llevaste en su compañía: sus viajes
   * contigo contando este (2 o más), en cuántos te dio propina y cuánto. Sin su
   * nombre ni su dirección.
   */
  clientTrips?: number
  clientTips?: number
  clientTipTotal?: number
  /**
   * El próximo: el pantallazo busca con él el rating del pasajero y, si es un
   * cliente que repites, abre su historial. Solo el id: nada del pasajero
   */
  upcomingId?: string
  /** En el resumen de varios: los números de los que son de un cliente que ya llevaste */
  repeatNumbers?: string[]
  /**
   * Un próximo que empezó solo a su hora (src/lib/dispatch-autostart.ts): el
   * trabajo de la app que nació, para que la pantalla abierta de su compañía lo
   * muestre en curso
   */
  started?: {
    mode: 'payment' | 'hourly'
    companyId: string
    entryId: string
    startTime: string
    existing: boolean
  }
}

/** Lo que el service worker (public/sw.js) muestra */
export interface PushAlert {
  title: string
  body: string
  /** Un aviso con la misma etiqueta reemplaza al anterior y vuelve a sonar */
  tag: string
  /** Lo que se abre al tocarlo */
  url: string
  /** mail: el correo conectado se desconectó (no es de un trabajo) */
  kind: 'job' | 'cancel' | 'time' | 'summary' | 'test' | 'started' | 'mail'
  card?: AlertCard
  /**
   * Cuándo llegó el correo al buzón de Meditron (ms). Con la hora de envío y
   * la de llegada al teléfono dice dónde se demoró un aviso: en ver el correo
   * o en el teléfono.
   */
  mailAt?: number | null
}

/** La suscripción como la da el navegador (PushSubscription.toJSON()) */
export interface BrowserSubscription {
  endpoint: string
  keys: { p256dh: string; auth: string }
}

const KEY_ID = 'vapid'
/** Para el servicio de avisos: quién los manda, por si necesita avisar de un problema */
const SUBJECT = process.env.VAPID_SUBJECT ?? 'https://meditron-liart.vercel.app'
/** Si el teléfono está apagado, el aviso espera hasta un día */
const TTL_SECONDS = 24 * 3600

/**
 * Los servicios de avisos de los navegadores. Solo a ellos se manda: así nadie
 * puede hacer que el servidor llame a otra dirección. PUSH_TEST_HOST (host:puerto)
 * suma uno para probar en local con un servicio falso.
 */
function isPushService(endpoint: string): boolean {
  let url: URL
  try {
    url = new URL(endpoint)
  } catch {
    return false
  }
  if (url.protocol !== 'https:' || url.username || url.password) return false
  const host = url.hostname.toLowerCase()
  if (process.env.PUSH_TEST_HOST && url.host === process.env.PUSH_TEST_HOST) return true
  if (url.port) return false
  return host === 'fcm.googleapis.com'
    || host === 'android.googleapis.com'
    || host === 'updates.push.services.mozilla.com'
    || host === 'web.push.apple.com'
    || host.endsWith('.push.apple.com')
    || host.endsWith('.notify.windows.com')
}

const BASE64URL = /^[A-Za-z0-9_-]+={0,2}$/

/** La suscripción que mandó el teléfono, si está completa y es de un servicio de avisos */
export function parseSubscription(value: unknown): BrowserSubscription | null {
  if (!value || typeof value !== 'object') return null
  const { endpoint, keys } = value as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } }
  if (typeof endpoint !== 'string' || endpoint.length > 2048 || !isPushService(endpoint)) return null
  const p256dh = keys?.p256dh
  const auth = keys?.auth
  if (typeof p256dh !== 'string' || typeof auth !== 'string') return null
  // La llave pública del teléfono (65 bytes) y el secreto (16 bytes), en base64url
  if (!BASE64URL.test(p256dh) || p256dh.length < 80 || p256dh.length > 100) return null
  if (!BASE64URL.test(auth) || auth.length < 16 || auth.length > 32) return null
  return { endpoint, keys: { p256dh, auth } }
}

interface VapidKeys {
  publicKey: string
  privateKey: string
}

let vapid: Promise<VapidKeys> | null = null

/** Las de las variables de entorno o, si no hay, las guardadas (se crean la primera vez) */
async function loadVapidKeys(): Promise<VapidKeys> {
  const publicKey = process.env.VAPID_PUBLIC_KEY
  const privateKey = process.env.VAPID_PRIVATE_KEY
  if (publicKey && privateKey) return { publicKey, privateKey }
  return withPushTables(async () => {
    const saved = await prisma.pushKey.findUnique({ where: { id: KEY_ID } })
    if (saved) return { publicKey: saved.publicKey, privateKey: saved.privateKey }
    const fresh = webpush.generateVAPIDKeys()
    try {
      await prisma.pushKey.create({ data: { id: KEY_ID, publicKey: fresh.publicKey, privateKey: fresh.privateKey } })
    } catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')) throw error
    }
    // Si otro servidor la creó al mismo tiempo, vale la que quedó guardada
    const row = await prisma.pushKey.findUniqueOrThrow({ where: { id: KEY_ID } })
    return { publicKey: row.publicKey, privateKey: row.privateKey }
  })
}

function vapidKeys(): Promise<VapidKeys> {
  vapid ??= loadVapidKeys().catch(error => {
    vapid = null
    throw error
  })
  return vapid
}

/** La llave pública que el teléfono necesita para suscribirse */
export async function pushPublicKey(): Promise<string> {
  return (await vapidKeys()).publicKey
}

/** Guarda el teléfono para este usuario (si era de otra cuenta en el mismo teléfono, pasa a esta) */
export async function saveSubscription(userId: string, subscription: BrowserSubscription): Promise<void> {
  const { endpoint, keys } = subscription
  await withPushTables(() => prisma.pushSubscription.upsert({
    where: { endpoint },
    create: { endpoint, p256dh: keys.p256dh, auth: keys.auth, userId },
    update: { p256dh: keys.p256dh, auth: keys.auth, userId },
  }))
}

/** Este teléfono deja de recibir avisos de esta cuenta */
export async function removeSubscription(userId: string, endpoint: string): Promise<void> {
  await withPushTables(() => prisma.pushSubscription.deleteMany({ where: { userId, endpoint } }))
}

/** Cuántos teléfonos del usuario reciben avisos */
export async function subscriptionCount(userId: string): Promise<number> {
  return withPushTables(() => prisma.pushSubscription.count({ where: { userId } }))
}

/**
 * Manda el aviso a todos los teléfonos del usuario y dice a cuántos llegó. Si un
 * teléfono ya no lo acepta (quitó el permiso o borró la app), se olvida.
 */
export async function sendPushToUser(userId: string, alert: PushAlert): Promise<number> {
  const subscriptions = await withPushTables(() => prisma.pushSubscription.findMany({ where: { userId } }))
  if (subscriptions.length === 0) return 0
  const keys = await vapidKeys()
  const payload = JSON.stringify({ ...alert, timestamp: Date.now() })
  const results = await Promise.all(subscriptions.map(async subscription => {
    if (!isPushService(subscription.endpoint)) return false
    try {
      await webpush.sendNotification(
        { endpoint: subscription.endpoint, keys: { p256dh: subscription.p256dh, auth: subscription.auth } },
        payload,
        {
          vapidDetails: { subject: SUBJECT, publicKey: keys.publicKey, privateKey: keys.privateKey },
          TTL: TTL_SECONDS,
          // Que llegue ya, aunque el teléfono esté ahorrando batería
          urgency: 'high',
          contentEncoding: 'aes128gcm',
          timeout: 10_000,
        },
      )
      await prisma.pushSubscription.update({ where: { id: subscription.id }, data: { lastSentAt: new Date() } }).catch(() => undefined)
      return true
    } catch (error) {
      if (error instanceof WebPushError && (error.statusCode === 404 || error.statusCode === 410)) {
        await prisma.pushSubscription.delete({ where: { id: subscription.id } }).catch(() => undefined)
        return false
      }
      // Sin la dirección del teléfono en el registro: es la llave para mandarle avisos
      console.error('Push failed:', error instanceof WebPushError ? `HTTP ${error.statusCode}` : error instanceof Error ? error.message : 'error')
      return false
    }
  }))
  return results.filter(Boolean).length
}
