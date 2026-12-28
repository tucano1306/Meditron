// Millas y tiempo de un viaje de A a B, pasando por sus paradas extra (las ST
// de la hoja del viaje) en orden: la ruta en carro más rápida, sin tráfico.
// Usa los servicios gratuitos de OpenStreetMap (Photon y Nominatim para
// encontrar las direcciones, OSRM para la ruta) desde el servidor, así el
// navegador sigue hablando solo con la app (CSP connect-src 'self').

import { findAddress, type Place } from './trip-geocode'
import { METERS_PER_MILE } from './geo'
import { TRIP_MILES_MAX } from './input'

const USER_AGENT = 'Meditron time clock (meditron-liart.vercel.app)'
/** Servidores de rutas: si el primero falla se prueba el siguiente */
const ROUTERS = [
  'https://routing.openstreetmap.de/routed-car/route/v1/driving/',
  'https://router.project-osrm.org/route/v1/driving/',
]

export interface TripRoute {
  miles: number
  minutes: number
  /** Lo que se encontró para A y para B (para que la persona lo confirme) */
  from: string
  to: string
  /** Lo que se encontró para cada parada, en orden (solo si el viaje tiene paradas) */
  stops?: string[]
}

export type TripRouteResult =
  | { ok: true; route: TripRoute }
  /** stop: cuál parada no se encontró (1 = la primera) */
  | { ok: false; reason: 'from_not_found' | 'to_not_found' | 'stop_not_found' | 'no_route' | 'too_far' | 'unavailable'; stop?: number }

// Direcciones ya encontradas en esta instancia del servidor (evita repetir
// búsquedas al recalcular el mismo viaje). Lo no encontrado no se guarda: pudo
// ser que el servicio estaba ocupado.
const geocodeCache = new Map<string, Place>()
const GEOCODE_CACHE_MAX = 300

function cacheKey(address: string): string {
  return address.trim().toLowerCase().replaceAll(/\s+/g, ' ')
}

async function findPlace(address: string): Promise<Place | null> {
  const key = cacheKey(address)
  const known = geocodeCache.get(key)
  if (known) return known
  const point = await findAddress(address)
  if (point) {
    if (geocodeCache.size >= GEOCODE_CACHE_MAX) {
      const oldest = geocodeCache.keys().next().value
      if (oldest !== undefined) geocodeCache.delete(oldest)
    }
    geocodeCache.set(key, point)
  }
  return point
}

/** La ruta que pasa por todos los puntos en ese orden (A, las paradas y B) */
async function drivingRoute(points: readonly Place[]): Promise<{ meters: number; seconds: number } | 'no_route' | null> {
  const coords = points.map(point => `${point.longitude},${point.latitude}`).join(';')
  for (const base of ROUTERS) {
    try {
      const res = await fetch(`${base}${coords}?overview=false&alternatives=false&steps=false`, {
        headers: { 'User-Agent': USER_AGENT },
        signal: AbortSignal.timeout(7000),
        cache: 'no-store',
      })
      const data = await res.json().catch(() => null) as { code?: string; routes?: { distance: number; duration: number }[] } | null
      if (data?.code === 'Ok' && data.routes?.[0]) {
        return { meters: data.routes[0].distance, seconds: data.routes[0].duration }
      }
      if (data?.code === 'NoRoute') return 'no_route'
    } catch { /* se prueba el siguiente servidor */ }
  }
  return null
}

/**
 * Calcula millas y minutos de A a B, pasando por las paradas en orden. Las
 * direcciones se buscan a la vez (una que se repite, una sola vez). Nunca
 * lanza: los fallos vienen en `reason`.
 */
export async function calculateTripRoute(from: string, to: string, stops: readonly string[] = []): Promise<TripRouteResult> {
  try {
    const lookups = new Map<string, Promise<Place | null>>()
    const find = (address: string) => {
      const key = cacheKey(address)
      let pending = lookups.get(key)
      if (!pending) {
        pending = findPlace(address)
        lookups.set(key, pending)
      }
      return pending
    }
    const [a, b, ...middle] = await Promise.all([find(from), find(to), ...stops.map(find)])
    if (!a) return { ok: false, reason: 'from_not_found' }
    const missing = middle.findIndex(place => !place)
    if (missing >= 0) return { ok: false, reason: 'stop_not_found', stop: missing + 1 }
    if (!b) return { ok: false, reason: 'to_not_found' }
    const waypoints = middle as Place[]

    const route = await drivingRoute([a, ...waypoints, b])
    if (route === 'no_route') return { ok: false, reason: 'no_route' }
    if (!route) return { ok: false, reason: 'unavailable' }

    const miles = Math.round((route.meters / METERS_PER_MILE) * 10) / 10
    if (miles > TRIP_MILES_MAX) return { ok: false, reason: 'too_far' }
    const minutes = route.meters === 0 ? 0 : Math.max(1, Math.round(route.seconds / 60))
    return {
      ok: true,
      route: { miles, minutes, from: a.label, to: b.label, ...(waypoints.length > 0 ? { stops: waypoints.map(place => place.label) } : {}) },
    }
  } catch (error) {
    console.error('Error calculating trip route:', error)
    return { ok: false, reason: 'unavailable' }
  }
}
