// Capturas del GPS de un trabajo (la ruta de A a B con distancia y tiempo,
// como el recibo de un viaje de Uber). Se guardan en la base de datos y se
// sirven desde la propia app, así cumplen la CSP (img-src 'self').

/** Capturas máximas por trabajo */
export const MAX_TRIP_PHOTOS = 3
/** Tamaño máximo de una captura ya comprimida (el límite de Vercel es ~4.5 MB) */
export const MAX_TRIP_PHOTO_BYTES = 3 * 1024 * 1024
/** Espacio máximo de capturas por usuario */
export const MAX_TRIP_PHOTO_BYTES_PER_USER = 200 * 1024 * 1024
/** Subidas máximas por usuario en una hora */
export const MAX_TRIP_UPLOADS_PER_HOUR = 40

export type TripPhotoMime = 'image/jpeg' | 'image/png' | 'image/webp'

/**
 * Tipo real de la imagen según sus primeros bytes (no se confía en lo que
 * dice el navegador). Cualquier otra cosa, SVG incluido, se rechaza.
 */
export function detectImageType(bytes: Uint8Array): TripPhotoMime | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg'
  const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
  if (bytes.length >= 8 && png.every((b, i) => bytes[i] === b)) return 'image/png'
  const ascii = (from: number, to: number) => String.fromCodePoint(...bytes.subarray(from, to))
  if (bytes.length >= 12 && ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'image/webp'
  return null
}

export function extensionOf(mime: string): string {
  if (mime === 'image/png') return 'png'
  if (mime === 'image/webp') return 'webp'
  return 'jpg'
}

/** Lo que el cliente ve de una captura (sin los bytes) */
export interface TripPhotoInfo {
  id: string
  mimeType: string
  size: number
  width: number | null
  height: number | null
  createdAt: string
}

export function tripPhotoUrl(id: string): string {
  return `/api/trip-photos/${encodeURIComponent(id)}`
}
