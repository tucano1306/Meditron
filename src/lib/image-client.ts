// Preparar en el teléfono una foto o captura antes de subirla: se reduce a
// JPEG para que suba rápido y ocupe poco (el texto se sigue leyendo bien).
// Solo navegador.

/** Lado mayor de la imagen que se sube */
export const MAX_IMAGE_SIDE = 1800
const JPEG_QUALITY = 0.8

async function loadImage(file: File): Promise<{ source: CanvasImageSource; width: number; height: number; release: () => void }> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file)
      return { source: bitmap, width: bitmap.width, height: bitmap.height, release: () => bitmap.close() }
    } catch { /* se intenta con <img> */ }
  }
  const url = URL.createObjectURL(file)
  const img = new Image()
  img.src = url
  try {
    await img.decode()
  } catch {
    URL.revokeObjectURL(url)
    throw new Error('No se pudo leer la imagen. Usa una captura de pantalla (JPG o PNG).')
  }
  return { source: img, width: img.naturalWidth, height: img.naturalHeight, release: () => URL.revokeObjectURL(url) }
}

/** Reduce la imagen a JPEG (máx. `maxSide` px) para que suba rápido y ocupe poco */
export async function compressImage(file: File, maxSide: number = MAX_IMAGE_SIDE): Promise<{ blob: Blob; width: number; height: number }> {
  const image = await loadImage(file)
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
