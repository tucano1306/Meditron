// Millas y tiempo de un viaje de A a B: la ruta en carro más rápida, sin
// tráfico. Usa los servicios gratuitos de OpenStreetMap (Nominatim para
// encontrar las direcciones y OSRM para la ruta) desde el servidor, así el
// navegador sigue hablando solo con la app (CSP connect-src 'self').

import { geocodeAddress } from './org-server'
import { METERS_PER_MILE } from './geo'
import { TRIP_MILES_MAX } from './input'

const USER_AGENT = 'Meditron time clock (meditron-liart.vercel.app)'
/** Servidores de rutas: si el primero falla se prueba el siguiente */
const ROUTERS = [
  'https://routing.openstreetmap.de/routed-car/route/v1/driving/',
  'https://router.project-osrm.org/route/v1/driving/',
]
/** Da preferencia a Florida al buscar direcciones (sin excluir otros estados) */
const FLORIDA_VIEWBOX = '-87.7,31.1,-79.8,24.3'
/** Nominatim pide como máximo una búsqueda por segundo */
const GEOCODE_GAP_MS = 1100

export interface TripRoute {
  miles: number
  minutes: number
  /** Lo que se encontró para A y para B (para que la persona lo confirme) */
  from: string
  to: string
}

export type TripRouteResult =
  | { ok: true; route: TripRoute }
  | { ok: false; reason: 'from_not_found' | 'to_not_found' | 'no_route' | 'too_far' | 'unavailable' }

type Point = { latitude: number; longitude: number; label: string }

// Direcciones ya encontradas en esta instancia del servidor (evita repetir
// búsquedas al recalcular el mismo viaje). Lo no encontrado no se guarda: pudo
// ser que el servicio estaba ocupado.
const geocodeCache = new Map<string, Point>()
const GEOCODE_CACHE_MAX = 300

function cacheKey(address: string): string {
  return address.trim().toLowerCase().replaceAll(/\s+/g, ' ')
}

async function findPlace(address: string): Promise<{ point: Point | null; cached: boolean }> {
  const key = cacheKey(address)
  const known = geocodeCache.get(key)
  if (known) return { point: known, cached: true }
  const point = await geocodeAddress(address, { viewbox: FLORIDA_VIEWBOX })
  if (point) {
    if (geocodeCache.size >= GEOCODE_CACHE_MAX) {
      const oldest = geocodeCache.keys().next().value
      if (oldest !== undefined) geocodeCache.delete(oldest)
    }
    geocodeCache.set(key, point)
  }
  return { point, cached: false }
}

/** "Fontainebleau, 4441, Collins Avenue, Miami Beach, ..." → las 3 primeras partes */
function shortLabel(label: string): string {
  return label.split(', ').slice(0, 3).join(', ')
}

async function drivingRoute(a: Point, b: Point): Promise<{ meters: number; seconds: number } | 'no_route' | null> {
  const coords = `${a.longitude},${a.latitude};${b.longitude},${b.latitude}`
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

/** Calcula millas y minutos de A a B. Nunca lanza: los fallos vienen en `reason`. */
export async function calculateTripRoute(from: string, to: string): Promise<TripRouteResult> {
  try {
    const a = await findPlace(from)
    if (!a.point) return { ok: false, reason: 'from_not_found' }
    const b = cacheKey(from) === cacheKey(to) ? { point: a.point, cached: true } : await (async () => {
      if (!a.cached) await new Promise(resolve => setTimeout(resolve, GEOCODE_GAP_MS))
      return findPlace(to)
    })()
    if (!b.point) return { ok: false, reason: 'to_not_found' }

    const route = await drivingRoute(a.point, b.point)
    if (route === 'no_route') return { ok: false, reason: 'no_route' }
    if (!route) return { ok: false, reason: 'unavailable' }

    const miles = Math.round((route.meters / METERS_PER_MILE) * 10) / 10
    if (miles > TRIP_MILES_MAX) return { ok: false, reason: 'too_far' }
    const minutes = route.meters === 0 ? 0 : Math.max(1, Math.round(route.seconds / 60))
    return { ok: true, route: { miles, minutes, from: shortLabel(a.point.label), to: shortLabel(b.point.label) } }
  } catch (error) {
    console.error('Error calculating trip route:', error)
    return { ok: false, reason: 'unavailable' }
  }
}
