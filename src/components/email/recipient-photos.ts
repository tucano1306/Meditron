// La foto de cada persona a quien le mandas el correo de revisión, guardada en
// este teléfono para no elegirla cada vez. Se guarda cuadrada (JPEG, pesa
// poco) y se pone redonda al armar el correo. Solo navegador.

import { RECIPIENT_PHOTO_SIDE } from '@/lib/recipient-photo'

interface StoredPhoto {
  /** data URL JPEG, cuadrada */
  readonly photo: string
  readonly at: number
}

/** Personas que se recuerdan (las de hace más tiempo se olvidan) */
const MAX_RECIPIENTS = 12
const storageKey = (userId: string) => `meditron:recipient-photos:${userId}`

/** La persona a quien va el correo: el primer correo de «Para», en minúsculas */
export function recipientOf(to: string): string | null {
  return to.split(/[\s,;]+/).map(item => item.trim().toLowerCase()).find(item => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(item)) ?? null
}

function readAll(userId: string): Record<string, StoredPhoto> {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(storageKey(userId)) ?? 'null')
    return parsed && typeof parsed === 'object' ? parsed as Record<string, StoredPhoto> : {}
  } catch {
    return {}
  }
}

/** La foto guardada de esa persona, o null */
export function savedPhoto(userId: string, recipient: string): string | null {
  const photo = readAll(userId)[recipient]?.photo
  return typeof photo === 'string' && photo.startsWith('data:image/') ? photo : null
}

/**
 * Guarda la foto de esa persona (null: la olvida). false: el teléfono no la
 * pudo guardar; igual va en este correo.
 */
export function rememberPhoto(userId: string, recipient: string, photo: string | null): boolean {
  const all = readAll(userId)
  delete all[recipient]
  if (photo) all[recipient] = { photo, at: Date.now() }
  const kept = Object.entries(all).sort(([, a], [, b]) => b.at - a.at).slice(0, MAX_RECIPIENTS)
  try {
    if (kept.length === 0) localStorage.removeItem(storageKey(userId))
    else localStorage.setItem(storageKey(userId), JSON.stringify(Object.fromEntries(kept)))
    return true
  } catch {
    return false
  }
}

/**
 * La foto del correo: redonda, con lo de afuera transparente (PNG). Así se ve
 * redonda en todos lados, también en Outlook para Windows, que no redondea las
 * imágenes, y con el modo oscuro.
 */
export function circlePng(square: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.onload = () => {
      const side = RECIPIENT_PHOTO_SIDE
      const canvas = document.createElement('canvas')
      canvas.width = side
      canvas.height = side
      const ctx = canvas.getContext('2d')
      if (!ctx) { reject(new Error('No se pudo preparar la foto')); return }
      ctx.imageSmoothingEnabled = true
      ctx.imageSmoothingQuality = 'high'
      ctx.drawImage(image, 0, 0, side, side)
      // Queda solo el círculo, con el borde suave
      ctx.globalCompositeOperation = 'destination-in'
      ctx.beginPath()
      ctx.arc(side / 2, side / 2, side / 2, 0, Math.PI * 2)
      ctx.fill()
      // Un borde fino, para que no se pierda si la foto tiene fondo blanco
      ctx.globalCompositeOperation = 'source-over'
      ctx.lineWidth = side / 72
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.1)'
      ctx.beginPath()
      ctx.arc(side / 2, side / 2, side / 2 - ctx.lineWidth / 2, 0, Math.PI * 2)
      ctx.stroke()
      resolve(canvas.toDataURL('image/png'))
    }
    image.onerror = () => reject(new Error('No se pudo abrir la foto guardada'))
    image.src = square
  })
}
