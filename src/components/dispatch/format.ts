// Cómo se ve la hora de un trabajo próximo: "11:00 AM", "Hoy", "Mañana",
// "vie 27 dic" y "en 3 h 20 min". Sin Prisma: es de la pantalla.

import { addDaysToKey } from '@/lib/date-keys'
import { getFloridaDateComponents, getFloridaDateString } from '@/lib/utils'

const DAY_SHORT = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb']
const MONTH_SHORT = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic']

/** "13:15" → "1:15 PM" */
export function time12(time: string | null): string | null {
  if (!time) return null
  const [h, m] = time.split(':').map(Number)
  if (!Number.isFinite(h) || !Number.isFinite(m)) return null
  const suffix = h < 12 ? 'AM' : 'PM'
  return `${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, '0')} ${suffix}`
}

/** "Hoy", "Mañana", "Ayer" o "vie 27 dic" (fechas de Florida) */
export function dayLabel(date: string | null, now: number): string | null {
  if (!date) return null
  const today = getFloridaDateString(new Date(now))
  if (date === today) return 'Hoy'
  if (date === addDaysToKey(today, 1)) return 'Mañana'
  if (date === addDaysToKey(today, -1)) return 'Ayer'
  const [y, m, d] = date.split('-').map(Number)
  const weekday = new Date(Date.UTC(y, m - 1, d)).getUTCDay()
  return `${DAY_SHORT[weekday]} ${d} ${MONTH_SHORT[m - 1]}`
}

/** "en 3 h 20 min", "en 12 min", "ahora", "hace 25 min" */
export function untilLabel(pickupAt: string | null, now: number): string | null {
  if (!pickupAt) return null
  const minutes = Math.round((new Date(pickupAt).getTime() - now) / 60_000)
  const span = (total: number) => {
    const h = Math.floor(total / 60)
    const min = total % 60
    if (h >= 48) return `${Math.round(h / 24)} días`
    if (h === 0) return `${min} min`
    return min === 0 ? `${h} h` : `${h} h ${min} min`
  }
  if (Math.abs(minutes) <= 2) return 'ahora'
  return minutes > 0 ? `en ${span(minutes)}` : `hace ${span(-minutes)}`
}

/** "2:21 PM": la hora de Florida de un instante (ISO) */
export function clockOf(iso: string): string | null {
  const at = new Date(iso)
  if (Number.isNaN(at.getTime())) return null
  const f = getFloridaDateComponents(at)
  return time12(`${String(f.hour % 24).padStart(2, '0')}:${String(f.minute).padStart(2, '0')}`)
}

/**
 * «Comenzar solos a su hora»: "Empieza solo a las 2:21 PM" (hoy), "Empieza
 * solo mañana a las 2:21 PM" o "Empieza solo el vie 2 ene a las 2:21 PM"
 */
export function autoStartLine(date: string | null, time: string | null, now: number): string | null {
  const clock = time12(time)
  if (!clock) return null
  const day = dayLabel(date, now)
  if (!day || day === 'Hoy') return `Empieza solo a las ${clock}`
  if (day === 'Mañana') return `Empieza solo mañana a las ${clock}`
  return `Empieza solo el ${day} a las ${clock}`
}

/**
 * Lo que se avisa al empezar un próximo: "Comenzaste el trabajo #272151", "El
 * trabajo #272151 empezó solo a las 2:21 PM" (a su hora) o, si ya lo tenías,
 * "El trabajo #272151 ya estaba en la app"
 */
export function startedText(jobNumber: string, started: { existing: boolean; startTime: string }, auto: boolean): string {
  if (started.existing) return `El trabajo #${jobNumber} ya estaba en la app`
  if (!auto) return `Comenzaste el trabajo #${jobNumber}`
  const clock = clockOf(started.startTime)
  return clock ? `El trabajo #${jobNumber} empezó solo a las ${clock}` : `El trabajo #${jobNumber} empezó solo`
}

/** Falta más de esto para la recogida: Comenzar pregunta antes */
export const ASK_BEFORE_MS = 2 * 3600 * 1000

/** Nombre corto del pasajero: "Ana P." */
export function shortName(name: string | null): string | null {
  if (!name) return null
  const parts = name.trim().split(/\s+/)
  if (parts.length < 2) return parts[0] ?? null
  return `${parts[0]} ${parts.at(-1)!.charAt(0)}.`
}
