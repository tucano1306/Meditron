// Lectura de imágenes con Claude que devuelve datos con un esquema JSON fijo.
// La usan los lectores de capturas de trabajos, reportes de pago y tickets de
// gasolina. Solo desde el servidor; la clave va en ANTHROPIC_API_KEY (Vercel).

import Anthropic from '@anthropic-ai/sdk'
import type { TripPhotoMime } from './trip-photos'

const MODEL = 'claude-opus-5-5'

export interface VisionImage {
  bytes: Uint8Array
  mimeType: TripPhotoMime
}

export type VisionFailure = 'busy' | 'unavailable' | 'refused'

export type VisionResult =
  | { ok: true; data: Record<string, unknown> }
  | { ok: false; reason: VisionFailure }

/** ¿Está configurada la lectura con IA? */
export function visionEnabled(): boolean {
  return Boolean(process.env.ANTHROPIC_API_KEY)
}

let anthropic: Anthropic | null = null
function client(): Anthropic {
  // Menos que el máximo de la función (60 s) para poder responder con un error claro
  anthropic ??= new Anthropic({ timeout: 55_000, maxRetries: 1 })
  return anthropic
}

interface ReadOptions {
  system: string
  schema: Record<string, unknown>
  /** Instrucción que acompaña a las imágenes */
  prompt: string
  images: readonly VisionImage[]
  /** low: copiar texto claro; medium: fotos de papel, números pequeños */
  effort: 'low' | 'medium'
}

/** Lee las imágenes y devuelve el JSON del esquema. Nunca lanza: los fallos vienen en `reason`. */
export async function readImagesAsJson({ system, schema, prompt, images, effort }: ReadOptions): Promise<VisionResult> {
  let response: Anthropic.Beta.BetaMessage
  try {
    response = await client().beta.messages.create({
      model: MODEL,
      max_tokens: 16000,
      // Si el modelo rechaza la imagen, la API la pasa sola a otro modelo
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort, format: { type: 'json_schema', schema } },
      system,
      messages: [{
        role: 'user',
        content: [
          ...images.map(image => ({
            type: 'image' as const,
            source: { type: 'base64' as const, media_type: image.mimeType, data: Buffer.from(image.bytes).toString('base64') },
          })),
          { type: 'text', text: prompt },
        ],
      }],
    })
  } catch (error) {
    if (error instanceof Anthropic.RateLimitError) return { ok: false, reason: 'busy' }
    if (error instanceof Anthropic.APIError) console.error('Error reading images:', error.status, error.message)
    else console.error('Error reading images:', error)
    return { ok: false, reason: 'unavailable' }
  }

  if (response.stop_reason === 'refusal') return { ok: false, reason: 'refused' }
  if (response.stop_reason !== 'end_turn') {
    console.error('Image reading stopped early:', response.stop_reason)
    return { ok: false, reason: 'unavailable' }
  }
  const text = response.content.find(block => block.type === 'text')
  try {
    const data = JSON.parse(text?.type === 'text' ? text.text : '') as unknown
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('not an object')
    return { ok: true, data: data as Record<string, unknown> }
  } catch {
    console.error('Image reading was not JSON')
    return { ok: false, reason: 'unavailable' }
  }
}

// ── Ayudas para limpiar lo leído ──────────────────────────────────────────────

/** Campo del esquema que puede venir vacío */
export function nullable(type: 'string' | 'integer' | 'number' | 'boolean') {
  return { anyOf: [{ type }, { type: 'null' }] }
}

/** Texto leído: sin espacios de más, sin partes tapadas ("*****") y con un máximo */
export function readText(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null
  const text = value
    .replaceAll(/\*{2,}/g, ' ')
    .replaceAll(/\s+/g, ' ')
    .replaceAll(/\s+,/g, ',')
    .replaceAll(/(?:,\s*){2,}/g, ', ')
    .replace(/^[\s,;.-]+|[\s,;]+$/g, '')
    .trim()
  return text ? text.slice(0, max).trim() : null
}

/** Fecha YYYY-MM-DD válida */
export function readDateKey(value: unknown): string | null {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null
  const date = new Date(`${value}T00:00:00Z`)
  return Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value ? null : value
}

/** Hora HH:MM (24 h) válida */
export function readTime(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const match = /^(\d{1,2}):(\d{2})$/.exec(value.trim())
  if (!match) return null
  const hour = Number(match[1])
  const minute = Number(match[2])
  return hour <= 23 && minute <= 59 ? `${String(hour).padStart(2, '0')}:${match[2]}` : null
}

/** Número dentro de un rango, o null */
export function readNumber(value: unknown, min: number, max: number): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max ? value : null
}
