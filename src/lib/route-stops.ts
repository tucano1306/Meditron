// Las paradas de un viaje entre la recogida y el destino, como vienen en la
// hoja del viaje de LPC y Dignitary: "ST:" es una parada extra (Extra Stop),
// puede haber varias en un mismo trabajo, y "WT:" es una espera ("Wait 2
// hours"), que no es un lugar. Van en el orden de la hoja. Sin dependencias:
// lo usan el servidor y la app.

/** stop: hay que pasar por ese lugar (ST) · wait: una espera (WT), no es un lugar */
export type RouteStopKind = 'stop' | 'wait'

export interface RouteStop {
  kind: RouteStopKind
  place: string
}

/** Las paradas que se guardan de un trabajo como máximo (y por las que pasa la ruta) */
export const MAX_ROUTE_STOPS = 8

/**
 * Lo guardado como paradas: la lista de ahora ({ kind, place }) o la de antes,
 * que solo tenía el texto ("Wait 2 hours" era una espera). Lo que no se
 * entiende se salta.
 */
export function routeStopsOf(value: unknown): RouteStop[] {
  if (!Array.isArray(value)) return []
  const stops: RouteStop[] = []
  for (const item of value) {
    if (stops.length >= MAX_ROUTE_STOPS) break
    if (typeof item === 'string') {
      const place = item.trim()
      if (place) stops.push({ kind: /^wait\b/i.test(place) ? 'wait' : 'stop', place })
      continue
    }
    if (!item || typeof item !== 'object') continue
    const { kind, place } = item as { kind?: unknown; place?: unknown }
    if ((kind === 'stop' || kind === 'wait') && typeof place === 'string' && place.trim()) stops.push({ kind, place: place.trim() })
  }
  return stops
}

/** Los lugares por donde pasa la ruta (sin las esperas), en orden */
export function stopPlaces(stops: readonly RouteStop[]): string[] {
  return stops.filter(stop => stop.kind === 'stop').map(stop => stop.place)
}

/**
 * Cómo se llama cada parada en la app: "Parada extra" si hay una sola,
 * "Parada 1", "Parada 2"… si hay varias, y "Espera" las esperas.
 */
export function stopLabels(stops: readonly RouteStop[]): string[] {
  const places = stops.filter(stop => stop.kind === 'stop').length
  let n = 0
  return stops.map(stop => {
    if (stop.kind === 'wait') return 'Espera'
    n++
    return places === 1 ? 'Parada extra' : `Parada ${n}`
  })
}
