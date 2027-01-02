// Los avisos de los trabajos que llegan por correo: uno nuevo, uno que
// cancelaron o uno al que le cambiaron la hora. Dicen lo que te toca, cuándo, el
// vehículo, de dónde a dónde y la compañía; nunca el pasajero ni la calle y el
// número (el aviso se puede ver con el teléfono bloqueado). Si el trabajo nuevo
// es de un cliente que ya llevaste en su compañía, el aviso lo dice con sus
// estrellas (una por viaje, contando este) y la propina que te dio. Llevan
// también la tarjeta del pantallazo que sale con la app abierta. Sin Prisma: se
// puede probar solo.

import type { UpcomingJob } from '@prisma/client'
import { dayLabel, time12 } from '@/components/dispatch/format'
import { vehicleTypeLabel } from './dispatch-mail'
import type { SavedOutcome, UpcomingEstimate } from './dispatch-store'
import { PROVIDER_LABEL, returnPath, type MailProvider } from './mail-connect-shared'
import type { AlertCard, PushAlert } from './push'
import type { RepeatSummary } from './repeat-clients'
import { formatCurrency, getFloridaDateComponents, getFloridaDateString } from './utils'

/** Lo del próximo que decide si hay aviso */
export type JobSnapshot = Pick<UpcomingJob, 'status' | 'pickupAt' | 'cancelledAt'>

/** Lo del próximo que va en el aviso */
export type AlertJob = Pick<UpcomingJob, 'id' | 'jobNumber' | 'pickupAt' | 'vehicleType' | 'vehicleClass' | 'car' | 'baseRate' | 'pickup' | 'dropoff' | 'payCompanyId' | 'companyId'>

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

/** Lo que se sabe del trabajo fuera del correo (alertDetailsOf en src/lib/dispatch-store.ts) */
export interface AlertDetails {
  /** El nombre de su compañía: solo la suya */
  company: string | null
  /** Lo que te tocaría, como en la tarjeta de Próximos */
  estimate: UpcomingEstimate | null
  /** Si es de un cliente que ya llevaste en su compañía: como las estrellas de su tarjeta en Próximos */
  repeat?: RepeatSummary | null
}

const NO_DETAILS: AlertDetails = { company: null, estimate: null }

/** En grande: lo que te toca (el % del Flat Rate), la hora del vehículo o, si no se sabe, el Flat Rate */
export function amountOf(baseRate: number | null, estimate: UpcomingEstimate | null): Pick<AlertCard, 'amount' | 'amountLabel' | 'amountNote'> {
  const flat = baseRate !== null && baseRate > 0 ? formatCurrency(baseRate) : null
  if (estimate?.per === 'job') return { amount: formatCurrency(estimate.amount), amountLabel: 'Te toca', amountNote: flat ? `Flat Rate ${flat}` : null }
  if (estimate?.per === 'hour') return { amount: `${formatCurrency(estimate.amount)}/h`, amountLabel: 'Por hora', amountNote: null }
  return flat ? { amount: flat, amountLabel: 'Flat Rate', amountNote: null } : { amount: null, amountLabel: null, amountNote: null }
}

function cardOf(job: AlertJob, now: number, details: AlertDetails): AlertCard {
  return {
    number: job.jobNumber,
    company: details.company,
    ...amountOf(job.baseRate, details.estimate),
    when: whenOf(job.pickupAt, now),
    vehicle: vehicleTypeLabel(job.vehicleType) ?? job.car,
    from: placeOf(job.pickup),
    to: placeOf(job.dropoff),
  }
}

/** Las estrellas en el aviso, una por viaje: hasta 5; con más, una estrella y el número ("⭐ 7"), como en la tarjeta */
export function starsText(trips: number): string {
  return trips <= 5 ? '⭐'.repeat(Math.max(0, trips)) : `⭐ ${trips}`
}

/** Lo del cliente que repites que va en la tarjeta (solo si es su segundo viaje o más) */
function repeatOf(repeat: RepeatSummary | null | undefined): Pick<AlertCard, 'clientTrips' | 'clientTips' | 'clientTipTotal'> {
  if (!repeat || repeat.trips < 2) return {}
  return repeat.tips > 0 && repeat.tipTotal > 0
    ? { clientTrips: repeat.trips, clientTips: repeat.tips, clientTipTotal: repeat.tipTotal }
    : { clientTrips: repeat.trips }
}

/**
 * "⭐⭐ Cliente repetido: su viaje número 2 contigo" (con más de 5, una
 * estrella: el número ya va escrito) y, si te dio propina, "💵 Te dio propina
 * 1 vez: $20.00"
 */
export function repeatLines(card: Pick<AlertCard, 'clientTrips' | 'clientTips' | 'clientTipTotal'>): string[] {
  const trips = card.clientTrips ?? 0
  if (trips < 2) return []
  const stars = trips <= 5 ? starsText(trips) : '⭐'
  const lines = [`${stars} Cliente repetido: su viaje número ${trips} contigo`]
  const tips = card.clientTips ?? 0
  if (tips > 0) lines.push(`💵 Te dio propina ${tips === 1 ? '1 vez' : `${tips} veces`}: ${formatCurrency(card.clientTipTotal ?? 0)}`)
  return lines
}

function routeOf({ from, to }: Pick<AlertCard, 'from' | 'to'>): string | null {
  if (from && to) return `${from} → ${to}`
  if (from) return `Desde ${from}`
  return to ? `A ${to}` : null
}

/**
 * "🔔 Nuevo trabajo · Te toca $94.50" (o el Flat Rate, o la hora; si no se sabe,
 * el número). De un cliente que ya llevaste, con sus estrellas: "🔔 Nuevo trabajo ⭐⭐ · …"
 */
function newJobTitle(card: AlertCard): string {
  const head = (card.clientTrips ?? 0) >= 2 ? `🔔 Nuevo trabajo ${starsText(card.clientTrips ?? 0)}` : '🔔 Nuevo trabajo'
  if (!card.amount) return `${head} #${card.number}`
  return card.amountLabel === 'Por hora' ? `${head} · ${card.amount}` : `${head} · ${card.amountLabel} ${card.amount}`
}

/** El aviso de un trabajo; `previous`: la hora de antes, si cambió */
export function jobAlert(kind: JobAlertKind, job: AlertJob, now: number, previous: Date | null = null, details: AlertDetails = NO_DETAILS): PushAlert {
  const card = cardOf(job, now, details)
  const tag = `job-${job.jobNumber}`
  const url = urlOf(job)
  if (kind === 'cancel') {
    const was = card.when ? `Era ${card.when.replace(/^Hoy|^Mañana/, word => word.toLowerCase())}` : 'Ya no tienes que hacerlo'
    return { kind, tag, url, card, title: `❌ Cancelaron el trabajo #${job.jobNumber}`, body: [was, details.company].filter(Boolean).join('\n') }
  }
  if (kind === 'time') {
    const before = whenOf(previous, now)
    return {
      kind, tag, url,
      card: { ...card, before },
      title: `🕒 Cambió la hora del trabajo #${job.jobNumber}`,
      body: [`Ahora: ${card.when ?? 'sin hora'}`, before && `Antes: ${before}`, details.company].filter(Boolean).join('\n'),
    }
  }
  // Un cliente que ya llevaste: sus estrellas y su propina van primero (se ven con el aviso cerrado)
  const repeat = repeatOf(details.repeat)
  // El próximo va siempre: el pantallazo trae con él el rating del pasajero (y el historial, si repite)
  const shown: AlertCard = { ...card, ...repeat, upcomingId: job.id }
  const lines = [
    ...repeatLines(shown),
    [card.when, card.vehicle].filter(Boolean).join(' · '),
    routeOf(card),
    // Sin monto, el número ya va en el título
    (card.amount ? [`#${job.jobNumber}`, details.company] : [details.company]).filter(Boolean).join(' · '),
  ].filter(Boolean)
  return { kind, tag, url, card: shown, title: newJobTitle(shown), body: lines.join('\n') || 'Ábrelo en Próximos' }
}

/**
 * El aviso de un próximo que empezó solo a la hora de la recogida («Comenzar
 * solos a su hora», src/lib/dispatch-autostart.ts): "▶️ Comenzó solo tu trabajo
 * #272151", cuándo, la compañía y de dónde a dónde. Con la misma etiqueta que
 * el aviso del trabajo: si ese sigue en el teléfono, este lo reemplaza.
 */
export function startedAlert(job: AlertJob, started: NonNullable<AlertCard['started']>, now: number, company: string | null): PushAlert {
  const card: AlertCard = { ...cardOf(job, now, { company, estimate: null }), started }
  const lines = [[card.when, company].filter(Boolean).join(' · '), routeOf(card)].filter(Boolean)
  return {
    kind: 'started',
    tag: `job-${job.jobNumber}`,
    url: urlOf(job),
    card,
    title: `▶️ Comenzó solo tu trabajo #${job.jobNumber}`,
    body: lines.join('\n') || 'Ya está en curso en Meditron',
  }
}

/**
 * Microsoft o Google le quitaron a Meditron el permiso de leer el correo del
 * chofer: sin este aviso no sabría que sus trabajos dejaron de entrar. Abre
 * «Trabajos por correo» para volver a conectarlo
 */
export function reconnectAlert(provider: MailProvider): PushAlert {
  return {
    kind: 'mail',
    tag: `mail-${provider}`,
    url: returnPath('reconectar', provider),
    title: `⚠️ Tu ${PROVIDER_LABEL[provider]} se desconectó`,
    body: 'Vuelve a dar permiso para que tus trabajos sigan entrando solos.',
  }
}

/** El aviso de prueba: un trabajo de ejemplo, para ver y oír cómo llega uno */
export function testAlert(mode: 'payment' | 'hourly', now: number): PushAlert {
  // En unas dos horas, redondeado al cuarto de hora
  const pickup = new Date(Math.ceil((now + 2 * 3_600_000) / 900_000) * 900_000)
  const hourly = mode === 'hourly'
  return {
    kind: 'test',
    tag: 'test',
    url: hourly ? '/dashboard/hourly' : '/dashboard/payment',
    title: '🔔 Así te avisa Meditron',
    body: [
      'Cuando llegue un trabajo nuevo verás cuánto te toca, la hora y de dónde a dónde.',
      '⭐⭐ Si es un cliente que ya llevaste, verás sus estrellas y su propina.',
    ].join('\n'),
    card: {
      number: null,
      company: null,
      amount: hourly ? `${formatCurrency(25)}/h` : formatCurrency(95),
      amountLabel: hourly ? 'Por hora' : 'Te toca',
      amountNote: 'Es un ejemplo',
      when: whenOf(pickup, now),
      vehicle: hourly ? 'Sprinter' : 'Suburban',
      from: 'MIA',
      to: 'Miami Beach',
      // Así sale un cliente que ya llevaste una vez (sin historial: es un ejemplo)
      clientTrips: 2,
      clientTips: 1,
      clientTipTotal: 20,
    },
  }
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
  const text = parts.length > 1 ? `${parts.slice(0, -1).join(', ')} y ${parts.at(-1)}` : parts[0] ?? `${alerts.length} avisos de trabajos`
  let icon = '❌'
  if (jobs > 0) icon = '🔔'
  else if (times > 0) icon = '🕒'
  const numbers = alerts.map(alert => alert.card?.number ?? /#(\S+)/.exec(alert.title)?.[1]).filter((n): n is string => Boolean(n))
  // Los nuevos que son de un cliente que ya llevaste
  const repeatNumbers = alerts
    .filter(alert => alert.kind === 'job' && (alert.card?.clientTrips ?? 0) >= 2)
    .map(alert => alert.card?.number)
    .filter((n): n is string => Boolean(n))
  const repeatLine = repeatNumbers.length > 0
    ? `${repeatNumbers.length === 1 ? '⭐ Cliente repetido' : '⭐ Clientes repetidos'}: ${repeatNumbers.map(n => `#${n}`).join(', ')}`
    : null
  const url = alerts[0]?.url ?? '/dashboard/payment'
  // Todos son de la misma compañía (alertsToSend los junta por compañía)
  const company = alerts[0]?.card?.company ?? null
  // El correo más nuevo: lo que tardó Meditron en ver la tanda
  const mailTimes = alerts.map(alert => alert.mailAt).filter((at): at is number => typeof at === 'number')
  return {
    kind: 'summary',
    tag: `jobs-${url}`,
    url,
    title: `${icon} ${text.charAt(0).toUpperCase()}${text.slice(1)}`,
    body: [numbers.map(n => `#${n}`).join(', '), repeatLine, company].filter(Boolean).join('\n'),
    card: {
      number: null, numbers, company, amount: null, amountLabel: null, amountNote: null, when: null, vehicle: null, from: null, to: null,
      ...(repeatNumbers.length > 0 ? { repeatNumbers } : {}),
    },
    mailAt: mailTimes.length > 0 ? Math.max(...mailTimes) : null,
  }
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
