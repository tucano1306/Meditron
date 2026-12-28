// Lo común de las rutas que leen imágenes con IA: saber si está activada,
// limitar las lecturas por usuario (cada una cuesta) y responder los fallos
// con un mensaje claro. Solo servidor.

import { NextResponse } from 'next/server'
import { countHits, recordHit } from './rate-limit'
import { visionEnabled, type VisionFailure } from './ai-vision'

const HOUR = 3600 * 1000

export function visionError(status: number, error: string) {
  return NextResponse.json({ success: false, error }, { status })
}

/**
 * Antes de leer: la IA está activada y el usuario no pasó su límite por hora.
 * Devuelve la respuesta de error, o null si se puede leer (y cuenta la lectura).
 */
export async function visionGate(key: string, maxPerHour: number): Promise<NextResponse | null> {
  if (!visionEnabled()) return visionError(503, 'La lectura con IA no está activada.')
  if (await countHits(key, HOUR) >= maxPerHour) {
    return visionError(429, 'Leíste muchas imágenes seguidas. Intenta en un rato o escribe los datos a mano.')
  }
  await recordHit(key)
  return null
}

const FAILURES: Record<VisionFailure, { status: number; error: string }> = {
  busy: { status: 429, error: 'El lector está ocupado. Intenta en un momento.' },
  unavailable: { status: 502, error: 'No se pudo leer la imagen. Intenta otra vez o escribe los datos a mano.' },
  refused: { status: 422, error: 'No se pudo leer esta imagen. Prueba con otra foto o escribe los datos a mano.' },
}

/** Respuesta de un fallo de lectura; `notWhat` es el mensaje cuando la imagen no es lo esperado */
export function visionFailure(reason: VisionFailure | 'not_expected', notWhat: string) {
  if (reason === 'not_expected') return visionError(422, notWhat)
  const { status, error } = FAILURES[reason]
  return visionError(status, error)
}

/** Una foto del marco de un trabajo trae varios trabajos enteros (pueden mezclarse) */
export function manyJobsText(count: number): string {
  return `Esta foto tiene ${count} trabajos. Toma una foto por trabajo, con el marco de la cámara.`
}
