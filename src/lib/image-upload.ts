// Imágenes que llegan en un formulario (multipart) para leerlas o guardarlas:
// se revisa el tamaño y el tipo real por sus primeros bytes (nunca el que dice
// el navegador). Solo servidor.

import { detectImageType, MAX_TRIP_PHOTO_BYTES } from './trip-photos'
import type { VisionImage } from './ai-vision'

type Result<T> = { ok: true; value: T } | { ok: false; error: string; status: number }

/** Lee las imágenes del campo `field` (de 1 a `max`) */
export async function imagesFromForm(form: FormData, field: string, max: number): Promise<Result<VisionImage[]>> {
  const files = form.getAll(field).filter((item): item is File => item instanceof Blob)
  if (files.length === 0) return { ok: false, error: 'No llegó ninguna imagen', status: 400 }
  if (files.length > max) return { ok: false, error: `Sube hasta ${max} ${max === 1 ? 'imagen' : 'imágenes'} a la vez`, status: 400 }
  const images: VisionImage[] = []
  for (const file of files) {
    if (file.size === 0) return { ok: false, error: 'Una de las imágenes está vacía', status: 400 }
    if (file.size > MAX_TRIP_PHOTO_BYTES) return { ok: false, error: 'Una imagen es muy grande (máx. 3 MB)', status: 413 }
    const bytes = new Uint8Array(await file.arrayBuffer())
    const mimeType = detectImageType(bytes)
    if (!mimeType) return { ok: false, error: 'Solo se aceptan imágenes JPG, PNG o WebP', status: 400 }
    images.push({ bytes, mimeType })
  }
  return { ok: true, value: images }
}

/** El formulario de la petición, o null si no es multipart válido */
export async function formOf(request: Request): Promise<FormData | null> {
  try {
    return await request.formData()
  } catch {
    return null
  }
}
