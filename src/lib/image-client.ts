// Preparar en el teléfono una foto o captura antes de subirla: se reduce a
// JPEG para que suba rápido y ocupe poco (el texto se sigue leyendo bien).
// Solo navegador.

/** Lado mayor de la imagen que se sube */
export const MAX_IMAGE_SIDE = 1800
const JPEG_QUALITY = 0.8

const UNREADABLE_ERROR = 'No se pudo abrir la imagen. Prueba con otra foto o una captura (JPG o PNG).'
const HEIF_ERROR = 'No se pudo abrir la foto HEIC. Tómala con la cámara desde la app o elige una en JPG o PNG.'
// Marcas de HEIC/HEIF (fotos de "alta eficiencia"): el navegador del teléfono no las abre
const HEIF_BRANDS = new Set(['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'mif1', 'msf1'])
/** Una foto HEIC pasada a JPEG: más grande que cualquier foto que se sube, para no perder letra */
const HEIF_MAX_SIDE = 3000
const HEIF_JPEG_QUALITY = 0.9
/** Lo más que se espera al decodificador de HEIC */
const HEIF_TIMEOUT_MS = 60_000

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

/** El navegador la abre tal cual (Safari abre las HEIC; Chrome en Android no) */
async function opensNatively(file: Blob): Promise<boolean> {
  if (typeof createImageBitmap === 'function') {
    const bitmap = await decodeBitmap(file)
    if (bitmap) {
      bitmap.close()
      return true
    }
  }
  const element = await decodeElement(file)
  element?.release()
  return element !== null
}

/** Dibuja la imagen en JPEG, reducida a `maxSide` como mucho */
async function drawJpeg(source: CanvasImageSource, sourceWidth: number, sourceHeight: number, maxSide: number, quality: number) {
  const scale = Math.min(1, maxSide / Math.max(sourceWidth, sourceHeight))
  const width = Math.max(1, Math.round(sourceWidth * scale))
  const height = Math.max(1, Math.round(sourceHeight * scale))
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  try {
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('No se pudo procesar la imagen')
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, width, height)
    ctx.drawImage(source, 0, 0, width, height)
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', quality))
    if (!blob) throw new Error('No se pudo procesar la imagen')
    return { blob, width, height, scale }
  } finally {
    // Los teléfonos tienen poca memoria para lienzos grandes: se suelta enseguida
    canvas.width = 1
    canvas.height = 1
  }
}

/**
 * La foto lista para usarse en la app: si viene en HEIC (fotos de "alta
 * eficiencia" de Samsung o iPhone) y el navegador no la abre, se pasa a JPEG
 * aquí mismo. El decodificador se carga solo cuando hace falta. Las demás
 * fotos quedan igual.
 */
export async function openableImage(file: File): Promise<File> {
  if (!(await isHeif(file)) || await opensNatively(file)) return file
  let bitmap: ImageBitmap | null = null
  try {
    // La versión sin eval: la página no lo permite
    const { heicTo } = await import('heic-to/csp')
    // Si el decodificador no contesta (poca memoria), no se queda esperando para siempre
    let timer: ReturnType<typeof setTimeout> | undefined
    const timeout = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('tardó demasiado')), HEIF_TIMEOUT_MS) })
    try {
      bitmap = await Promise.race([heicTo({ blob: file, type: 'bitmap' }), timeout])
    } finally {
      clearTimeout(timer)
    }
    const { blob } = await drawJpeg(bitmap, bitmap.width, bitmap.height, HEIF_MAX_SIDE, HEIF_JPEG_QUALITY)
    const name = `${file.name.replace(/\.[^./]*$/, '') || 'foto'}.jpg`
    return new File([blob], name, { type: 'image/jpeg', lastModified: file.lastModified })
  } catch (error) {
    console.error('No se pudo pasar la foto HEIC a JPEG:', error)
    throw new Error(HEIF_ERROR)
  } finally {
    bitmap?.close()
  }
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
export async function compressImage(picked: File, maxSide: number = MAX_IMAGE_SIDE): Promise<{ blob: Blob; width: number; height: number }> {
  // Una HEIC que no se pasó a JPEG al elegirla (p. ej. de una revisión guardada)
  const file = await openableImage(picked)
  const image = await loadImage(file, maxSide)
  try {
    const { blob, width, height, scale } = await drawJpeg(image.source, image.width, image.height, maxSide, JPEG_QUALITY)
    // Si la original ya era más liviana y del mismo tamaño, se sube tal cual
    const keepOriginal = scale === 1 && file.size <= blob.size && ['image/jpeg', 'image/webp'].includes(file.type)
    return { blob: keepOriginal ? file : blob, width, height }
  } finally {
    image.release()
  }
}
