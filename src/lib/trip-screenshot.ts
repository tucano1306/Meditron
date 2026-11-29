// Lee la captura del GPS (Google Maps, Waze...) con Claude y saca la ruta:
// recogida (A), destino (B), el tiempo de la ruta y las millas si se ven.
// Se usa desde el servidor; la clave va en ANTHROPIC_API_KEY (Vercel). Sin
// clave la función no se ofrece en la app.

import Anthropic from '@anthropic-ai/sdk'
import { TRIP_MILES_MAX, TRIP_MINUTES_MAX, TRIP_PLACE_MAX } from './input'

const MODEL = 'claude-opus-5-5'

export interface TripReading {
  from: string | null
  to: string | null
  /** Tiempo de la ruta elegida en la app, en minutos */
  minutes: number | null
  /** Solo si la captura muestra la distancia */
  miles: number | null
}

export type TripReadResult =
  | { ok: true; reading: TripReading }
  | { ok: false; reason: 'not_route' | 'busy' | 'unavailable' }

/** ¿Está configurada la lectura de capturas? */
export function tripReadingEnabled(): boolean {
  return Boolean(process.env.ANTHROPIC_API_KEY)
}

let anthropic: Anthropic | null = null
function client(): Anthropic {
  anthropic ??= new Anthropic({ timeout: 60_000, maxRetries: 1 })
  return anthropic
}

const SYSTEM = `You read screenshots that drivers take of a navigation app (usually Google Maps; sometimes Waze or Apple Maps) showing the route of a trip. Return the trip shown on the screen:

- from: the starting point (A) exactly as the app writes it, for example in the origin field at the top. If the start is the phone's current location ("Your location", "Tu ubicación"), return null.
- to: the destination (B) exactly as the app writes it.
- minutes: the driving time of the selected route, in minutes ("1 hr 38 min" is 98). The selected route is the one drawn in blue and whose time appears in the bottom panel; gray lines are alternatives. Return null if no time is written.
- miles: the distance of the selected route in miles, only if the screen writes it (convert kilometers to miles). Never estimate it from the map; return null if it is not written.

Copy each place as written (a street address or a place name). Do not add a city, state or ZIP code that is not on the screen. If the text is cut off with "...", return the visible part without the dots. If the image is not a navigation app showing a trip, set is_route to false and the other fields to null.`

const nullable = (type: 'string' | 'integer' | 'number') => ({ anyOf: [{ type }, { type: 'null' }] })

const SCHEMA = {
  type: 'object',
  properties: {
    is_route: { type: 'boolean' },
    from: nullable('string'),
    to: nullable('string'),
    minutes: nullable('integer'),
    miles: nullable('number'),
  },
  required: ['is_route', 'from', 'to', 'minutes', 'miles'],
  additionalProperties: false,
}

const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const
type ImageType = typeof IMAGE_TYPES[number]
const isImageType = (value: string): value is ImageType => (IMAGE_TYPES as readonly string[]).includes(value)

/** "347 Don Shula Dr, Miami Gardens, ..." → sin los puntos ni la coma final; "Your location" no es una dirección */
function place(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const text = value.replace(/[\s,;]*(?:\.\.\.|…)?[\s,;]*$/, '').trim().slice(0, TRIP_PLACE_MAX).trim()
  if (text.length < 3 || /^(your location|tu ubicaci[oó]n|mi ubicaci[oó]n)$/i.test(text)) return null
  return text
}

function minutesOf(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= TRIP_MINUTES_MAX ? value : null
}

function milesOf(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0 || value > TRIP_MILES_MAX) return null
  return Math.round(value * 10) / 10
}

/** Lee la captura. Nunca lanza: los fallos vienen en `reason`. */
export async function readTripScreenshot(image: Uint8Array, mimeType: string): Promise<TripReadResult> {
  if (!isImageType(mimeType)) return { ok: false, reason: 'not_route' }
  let response: Anthropic.Beta.BetaMessage
  try {
    response = await client().beta.messages.create({
      model: MODEL,
      max_tokens: 16000,
      // Si el modelo rechaza la captura, la API la pasa sola a otro modelo
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      // Copiar texto de una imagen no necesita pensar mucho
      output_config: { effort: 'low', format: { type: 'json_schema', schema: SCHEMA } },
      system: SYSTEM,
      messages: [{
        role: 'user',
        content: [
          { type: 'image', source: { type: 'base64', media_type: mimeType, data: Buffer.from(image).toString('base64') } },
          { type: 'text', text: 'Read the trip in this screenshot.' },
        ],
      }],
    })
  } catch (error) {
    if (error instanceof Anthropic.RateLimitError) return { ok: false, reason: 'busy' }
    if (error instanceof Anthropic.APIError) console.error('Error reading trip screenshot:', error.status, error.message)
    else console.error('Error reading trip screenshot:', error)
    return { ok: false, reason: 'unavailable' }
  }

  if (response.stop_reason === 'refusal') return { ok: false, reason: 'not_route' }
  if (response.stop_reason !== 'end_turn') {
    console.error('Trip screenshot reading stopped early:', response.stop_reason)
    return { ok: false, reason: 'unavailable' }
  }
  const text = response.content.find(block => block.type === 'text')
  let data: Record<string, unknown>
  try {
    data = JSON.parse(text?.type === 'text' ? text.text : '') as Record<string, unknown>
  } catch {
    console.error('Trip screenshot reading was not JSON')
    return { ok: false, reason: 'unavailable' }
  }

  const reading: TripReading = {
    from: place(data.from),
    to: place(data.to),
    minutes: minutesOf(data.minutes),
    miles: milesOf(data.miles),
  }
  const found = reading.from || reading.to || reading.minutes != null || reading.miles != null
  if (data.is_route !== true || !found) return { ok: false, reason: 'not_route' }
  return { ok: true, reading }
}
