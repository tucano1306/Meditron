// Cuándo llegó a este teléfono el último aviso de trabajos y cuánto tardó
// desde que salió del servidor. Lo anota public/sw.js al recibirlo, también
// con la app cerrada. Si tardó, el teléfono está frenando a Chrome en segundo
// plano (ahorro de batería): el aviso se queda esperando y sale recién al
// abrir la app. Así la app lo nota sola y explica cómo quitar ese freno.
// Con la hora en que el correo llegó a Meditron se ve también si la demora
// fue de Meditron en ver el correo.

import { dayLabel, time12 } from '@/components/dispatch/format'
import { getFloridaDateComponents, getFloridaDateString } from './utils'

/** Donde lo deja public/sw.js (la misma caché del idioma de los avisos) */
export const DELIVERY_CACHE = 'meditron-prefs'
export const DELIVERY_URL = '/prefs/last-alert'

/** Si tarda más que esto desde que sale del servidor, llegó tarde (normalmente son segundos) */
export const LATE_AFTER_MS = 60_000

/**
 * Sin la app abierta, Meditron ve un correo cuando GitHub revisa el buzón
 * (cada 5 a 10 min, a veces algo más). Pasado esto, la demora fue de Meditron.
 */
export const SLOW_CHECK_AFTER_MS = 20 * 60_000

export interface AlertDelivery {
  /** 'job', 'cancel', 'time', 'summary' o 'test' */
  kind: string | null
  /** Cuándo llegó el correo al buzón de Meditron (ms; los de prueba no tienen) */
  mailAt: number | null
  /** Cuándo lo mandó el servidor (ms) */
  sentAt: number | null
  /** Cuándo llegó al teléfono (ms) */
  receivedAt: number
  /** Si la app estaba a la vista cuando llegó */
  appOpen: boolean
}

function isTime(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
}

/** Lo que guardó el service worker, si está completo */
export function parseDelivery(value: unknown): AlertDelivery | null {
  if (!value || typeof value !== 'object') return null
  const { kind, mailAt, sentAt, receivedAt, appOpen } = value as Record<string, unknown>
  if (!isTime(receivedAt)) return null
  return {
    kind: typeof kind === 'string' ? kind : null,
    mailAt: isTime(mailAt) ? mailAt : null,
    sentAt: isTime(sentAt) ? sentAt : null,
    receivedAt,
    appOpen: appOpen === true,
  }
}

/** El último aviso que llegó a este teléfono (null si todavía no llegó ninguno) */
export async function lastDelivery(): Promise<AlertDelivery | null> {
  if (typeof caches === 'undefined') return null
  try {
    const cache = await caches.open(DELIVERY_CACHE)
    const saved = await cache.match(DELIVERY_URL)
    return saved ? parseDelivery(await saved.json()) : null
  } catch {
    return null
  }
}

/** Cuánto tardó en llegar (null si no se sabe cuándo salió) */
export function delayOf(delivery: AlertDelivery): number | null {
  return delivery.sentAt === null ? null : Math.max(0, delivery.receivedAt - delivery.sentAt)
}

export function isLate(delivery: AlertDelivery): boolean {
  const delay = delayOf(delivery)
  return delay !== null && delay > LATE_AFTER_MS
}

/** Cuánto tardó Meditron en ver el correo y mandar el aviso (null si no se sabe) */
export function waitOf(delivery: AlertDelivery): number | null {
  return delivery.mailAt === null || delivery.sentAt === null ? null : Math.max(0, delivery.sentAt - delivery.mailAt)
}

export function isSlowCheck(delivery: AlertDelivery): boolean {
  const wait = waitOf(delivery)
  return wait !== null && wait > SLOW_CHECK_AFTER_MS
}

/** "45 s", "6 min", "1 h 10 min" */
export function delayText(ms: number): string {
  const seconds = Math.round(ms / 1000)
  if (seconds < 60) return `${seconds} s`
  const minutes = Math.round(seconds / 60)
  if (minutes < 60) return `${minutes} min`
  const h = Math.floor(minutes / 60)
  const min = minutes % 60
  return min === 0 ? `${h} h` : `${h} h ${min} min`
}

/** El día y la hora en Florida */
function floridaParts(ms: number): { day: string; time: string } {
  const at = new Date(ms)
  const f = getFloridaDateComponents(at)
  return { day: getFloridaDateString(at), time: time12(`${String(f.hour % 24).padStart(2, '0')}:${String(f.minute).padStart(2, '0')}`) ?? '' }
}

/** "Hoy · 5:41 PM" o "vie 26 dic · 5:41 PM" (en Florida) */
export function whenText(ms: number, now: number): string {
  const { day, time } = floridaParts(ms)
  return [dayLabel(day, now), time].filter(Boolean).join(' · ')
}

/** Cuándo llegó al teléfono: "Hoy · 5:41 PM" */
export function receivedText(delivery: AlertDelivery, now: number): string {
  return whenText(delivery.receivedAt, now)
}

/** "5:33 PM" si es el mismo día que `reference`; si no, con el día delante */
export function clockText(ms: number, reference: number, now: number): string {
  const { day, time } = floridaParts(ms)
  return day === floridaParts(reference).day ? time : whenText(ms, now)
}
