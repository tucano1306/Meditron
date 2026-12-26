// Los avisos de los trabajos que llegan por correo: uno nuevo, uno que
// cancelaron o uno al que le cambiaron la hora. Dicen cuándo, el vehículo, de
// dónde a dónde y la tarifa; nunca el pasajero ni la calle y el número (el aviso
// se puede ver con el teléfono bloqueado). Sin Prisma: se puede probar solo.

import type { UpcomingJob } from '@prisma/client'
import { dayLabel, time12 } from '@/components/dispatch/format'
import { vehicleTypeLabel } from './dispatch-mail'
import type { SavedOutcome } from './dispatch-store'
import type { PushAlert } from './push'
import { formatCurrency, getFloridaDateComponents, getFloridaDateString } from './utils'

/** Lo del próximo que decide si hay aviso */
export type JobSnapshot = Pick<UpcomingJob, 'status' | 'pickupAt' | 'cancelledAt'>

/** Lo del próximo que va en el aviso */
export type AlertJob = Pick<UpcomingJob, 'jobNumber' | 'pickupAt' | 'vehicleType' | 'vehicleClass' | 'car' | 'baseRate' | 'pickup' | 'dropoff' | 'payCompanyId' | 'companyId'>

export type JobAlertKind = 'job' | 'cancel' | 'time'

/**
 * Qué avisar después de guardar el correo de un trabajo, comparando el próximo
 * antes y después: uno nuevo (o que te despacharon otra vez), uno que
 * cancelaron o uno con otra hora de recogida. Lo demás no avisa.
 */
export function alertKindOf(before: JobSnapshot | null, after: JobSnapshot | null, outcome: SavedOutcome): JobAlertKind | null {
  if (!after || outcome === 'ignored') return null
  if (outcome === 'cancel') return after.cancelledAt && !before?.cancelledAt && after.status === 'upcoming' ? 'cancel' : null
  // Ya empezado (lo anotaste en la app) o descartado: no hace falta avisar
  if (after.status !== 'upcoming' || after.cancelledAt) return null
  if (!before || before.status !== 'upcoming' || before.cancelledAt) return 'job'
  const was = before.pickupAt?.getTime() ?? null
  const now = after.pickupAt?.getTime() ?? null
  return was !== null && now !== null && was !== now ? 'time' : null
}

const STREET_SUFFIX = /^(?:st|street|ave|avenue|blvd|boulevard|dr|drive|rd|road|way|ln|lane|ct|court|pl|place|pkwy|parkway|hwy|highway|ter|terrace|cir|circle|trl|trail|plz|plaza|cswy|causeway|sq|square)\.?$/i
const STATE_ZIP = /^[A-Z]{2}(?:\s+\d{5}(?:-\d{4})?)?$/
const MAX_PLACE = 28

function clip(text: string): string {
  const clean = text.replaceAll(/\s+/g, ' ').trim()
  return clean.length > MAX_PLACE ? `${clean.slice(0, MAX_PLACE - 1).trimEnd()}…` : clean
}

/** La ciudad de "400 Las Olas Blvd Fort Lauderdale": lo que sigue a la calle */
function cityAfterStreet(text: string): string | null {
  const words = text.trim().split(/\s+/)
  let last = -1
  words.forEach((word, i) => { if (STREET_SUFFIX.test(word)) last = i })
  const city = last >= 0 ? words.slice(last + 1).join(' ') : ''
  return city && !/\d/.test(city) ? city : null
}

/** "Hotel Ejemplo 200 Ocean Dr Miami Beach" → "Hotel Ejemplo" (sin la calle que sigue al nombre) */
function nameBeforeStreet(text: string): string {
  const match = /^(.*?\D)\s+(\d+\s+.*)$/.exec(text)
  return match && match[2].split(/\s+/).some(word => STREET_SUFFIX.test(word)) ? match[1] : text
}

/**
 * El lugar en pocas palabras: el aeropuerto ("MIA"), el nombre del sitio
 * ("Hard Rock Towers", "PORT OF MIAMI") o la ciudad de una dirección. Nunca la
 * calle con su número: puede ser la casa de alguien.
 */
export function placeOf(address: string | null): string | null {
  if (!address) return null
  const text = address.trim()
  const airport = /^([A-Z]{3})\s+-\s+/.exec(text)
  if (airport) return airport[1]
  const named = /^\(([^()]+)\)/.exec(text)
  if (named) return clip(named[1])
  const parts = text.split(',').map(part => part.trim()).filter(Boolean)
  if (parts.length === 0) return null
  if (!/^\d/.test(parts[0])) return clip(nameBeforeStreet(parts[0].split(' / ')[0]))
  // Una dirección con número: solo la ciudad, si se reconoce
  const beforeState = parts.findIndex((part, i) => i > 0 && STATE_ZIP.test(part))
  const cityPart = beforeState > 0 ? parts[beforeState - 1] : parts.length > 1 ? parts[1] : parts[0]
  if (!/^\d/.test(cityPart) && cityPart !== parts[0]) return clip(cityPart)
  const city = cityAfterStreet(cityPart)
  return city ? clip(city) : null
}

/** "Hoy · 7:30 AM", "Mañana · 7:30 AM" o "sáb 27 dic · 7:30 AM" (en Florida) */
export function whenOf(pickupAt: Date | null, now: number): string | null {
  if (!pickupAt) return null
  const f = getFloridaDateComponents(pickupAt)
  const day = dayLabel(getFloridaDateString(pickupAt), now)
  const time = time12(`${String(f.hour % 24).padStart(2, '0')}:${String(f.minute).padStart(2, '0')}`)
  return [day, time].filter(Boolean).join(' · ') || null
}

/**
 * Dónde se ve el trabajo al tocar el aviso: su compañía en Por Pago o Por Hora.
 * Sin compañía todavía, donde se pregunta de cuál es (los buses en Por Hora).
 */
export function urlOf(job: Pick<AlertJob, 'companyId' | 'payCompanyId' | 'vehicleClass'>): string {
  if (job.payCompanyId) return `/dashboard/payment?company=${encodeURIComponent(job.payCompanyId)}`
  if (job.companyId) return `/dashboard/hourly?company=${encodeURIComponent(job.companyId)}`
  return job.vehicleClass === 'bus' ? '/dashboard/hourly' : '/dashboard/payment'
}

/** El aviso de un trabajo; `previous`: la hora de antes, si cambió */
export function jobAlert(kind: JobAlertKind, job: AlertJob, now: number, previous: Date | null = null): PushAlert {
  const when = whenOf(job.pickupAt, now)
  const tag = `job-${job.jobNumber}`
  const url = urlOf(job)
  if (kind === 'cancel') {
    return { kind, tag, url, title: `Cancelaron el trabajo #${job.jobNumber}`, body: when ? `Era ${when.replace(/^Hoy|^Mañana/, word => word.toLowerCase())}` : 'Ya no tienes que hacerlo' }
  }
  if (kind === 'time') {
    const before = whenOf(previous, now)
    return { kind, tag, url, title: `Cambió la hora del trabajo #${job.jobNumber}`, body: [`Ahora: ${when ?? 'sin hora'}`, before && `Antes: ${before}`].filter(Boolean).join('\n') }
  }
  const vehicle = vehicleTypeLabel(job.vehicleType) ?? job.car
  const from = placeOf(job.pickup)
  const to = placeOf(job.dropoff)
  const route = from && to ? `${from} → ${to}` : from ? `Desde ${from}` : to ? `A ${to}` : null
  const rate = job.baseRate !== null && job.baseRate > 0 ? formatCurrency(job.baseRate) : null
  const lines = [[when, vehicle].filter(Boolean).join(' · '), [route, rate].filter(Boolean).join(' · ')].filter(Boolean)
  return { kind, tag, url, title: `Nuevo trabajo #${job.jobNumber}`, body: lines.join('\n') || 'Ábrelo en Próximos' }
}

/** Hasta tres avisos sueltos; si llegan más juntos, uno por compañía que los resume */
export const MAX_SEPARATE_ALERTS = 3

/** Uno solo para varios de la misma compañía: "4 trabajos nuevos y 1 cancelado" con sus números */
export function summaryAlert(alerts: readonly PushAlert[]): PushAlert {
  const count = (kind: PushAlert['kind']) => alerts.filter(alert => alert.kind === kind).length
  const jobs = count('job')
  const times = count('time')
  const cancels = count('cancel')
  const parts = [
    jobs > 0 && `${jobs} ${jobs === 1 ? 'trabajo nuevo' : 'trabajos nuevos'}`,
    times > 0 && `${times} con otra hora`,
    cancels > 0 && `${cancels} ${cancels === 1 ? 'cancelado' : 'cancelados'}`,
  ].filter((part): part is string => Boolean(part))
  const title = parts.length > 1 ? `${parts.slice(0, -1).join(', ')} y ${parts.at(-1)}` : parts[0] ?? `${alerts.length} avisos de trabajos`
  const numbers = alerts.map(alert => /#(\S+)/.exec(alert.title)?.[1]).filter(Boolean).map(n => `#${n}`)
  const url = alerts[0]?.url ?? '/dashboard/payment'
  return { kind: 'summary', tag: `jobs-${url}`, url, title: title.charAt(0).toUpperCase() + title.slice(1), body: numbers.join(', ') }
}

/**
 * Los avisos de un usuario después de leer el buzón: sueltos si son pocos; si
 * no, uno por compañía (el destino del aviso es su compañía: nunca se juntan
 * trabajos de dos compañías en un aviso).
 */
export function alertsToSend(alerts: readonly PushAlert[]): PushAlert[] {
  if (alerts.length <= MAX_SEPARATE_ALERTS) return [...alerts]
  const byCompany = new Map<string, PushAlert[]>()
  for (const alert of alerts) byCompany.set(alert.url, [...byCompany.get(alert.url) ?? [], alert])
  return [...byCompany.values()].map(group => group.length === 1 ? group[0] : summaryAlert(group))
}
