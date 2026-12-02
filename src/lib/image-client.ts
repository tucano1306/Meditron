// Preparar en el teléfono una foto o captura antes de subirla: se reduce a
// JPEG para que suba rápido y ocupe poco (el texto se sigue leyendo bien).
// Solo navegador.

/** Lado mayor de la imagen que se sube */
export const MAX_IMAGE_SIDE = 1800
const JPEG_QUALITY = 0.8

const UNREADABLE_ERROR = 'No se pudo abrir la imagen. Prueba con otra foto o una captura (JPG o PNG).'
const HEIF_ERROR = 'La foto está en formato HEIC, que no se puede abrir aquí. Tómala con la cámara desde la app o elige una en JPG o PNG.'
// Marcas de HEIC/HEIF (fotos de "alta eficiencia"): el navegador del teléfono no las abre
const HEIF_BRANDS = new Set(['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'mif1', 'msf1'])

interface LoadedImage {
  source: CanvasImageSource
  width: number
  height: number
  release: () => void
}

async function isHeif(file: Blob): Promise<boolean> {
  try {
    const head = new Uint8Array(await file.slice(0, 12).arrayBuffer())
    const box = String.fromCharCode(...head.slice(4, 12))
    return box.startsWith('ftyp') && HEIF_BRANDS.has(box.slice(4))
  } catch {
    return false
  }
}

async function decodeBitmap(file: Blob, options?: ImageBitmapOptions): Promise<ImageBitmap | null> {
  try {
    return options ? await createImageBitmap(file, options) : await createImageBitmap(file)
  } catch {
    return null
  }
}

/** Con <img> (onload, no decode(): en algunos teléfonos decode() falla con fotos grandes) */
function decodeElement(file: Blob): Promise<LoadedImage | null> {
  return new Promise(resolve => {
    const url = URL.createObjectURL(file)
    const img = new Image()
    img.onload = () => {
      if (img.naturalWidth > 0 && img.naturalHeight > 0) {
        resolve({ source: img, width: img.naturalWidth, height: img.naturalHeight, release: () => URL.revokeObjectURL(url) })
      } else {
        URL.revokeObjectURL(url)
        resolve(null)
      }
    }
    img.onerror = () => {
      URL.revokeObjectURL(url)
      resolve(null)
    }
    img.src = url
  })
}

/**
 * Abre la imagen. Si la foto es muy grande para abrirla entera (pasa con las
 * cámaras de muchos megapíxeles), se abre ya reducida.
 */
async function loadImage(file: Blob, maxSide: number): Promise<LoadedImage> {
  if (typeof createImageBitmap === 'function') {
    const bitmap = await decodeBitmap(file)
      ?? await decodeBitmap(file, { resizeWidth: maxSide, resizeQuality: 'high' })
    if (bitmap) return { source: bitmap, width: bitmap.width, height: bitmap.height, release: () => bitmap.close() }
  }
  const element = await decodeElement(file)
  if (element) return element
  throw new Error(await isHeif(file) ? HEIF_ERROR : UNREADABLE_ERROR)
}

/** Reduce la imagen a JPEG (máx. `maxSide` px) para que suba rápido y ocupe poco */
export async function compressImage(file: File, maxSide: number = MAX_IMAGE_SIDE): Promise<{ blob: Blob; width: number; height: number }> {
  const image = await loadImage(file, maxSide)
  try {
    const scale = Math.min(1, maxSide / Math.max(image.width, image.height))
    const width = Math.max(1, Math.round(image.width * scale))
    const height = Math.max(1, Math.round(image.height * scale))
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('No se pudo procesar la imagen')
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, width, height)
    ctx.drawImage(image.source, 0, 0, width, height)
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', JPEG_QUALITY))
    if (!blob) throw new Error('No se pudo procesar la imagen')
    // Si la original ya era más liviana y del mismo tamaño, se sube tal cual
    const keepOriginal = scale === 1 && file.size <= blob.size && ['image/jpeg', 'image/webp'].includes(file.type)
    return { blob: keepOriginal ? file : blob, width, height }
  } finally {
    image.release()
  }
}
