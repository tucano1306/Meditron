// Fotos de «un trabajo por foto» (JobFrameCamera): se marcan para que al leerlas
// el servidor sepa que traen un solo trabajo (y no mezcle pedazos de los
// vecinos). Y la pantalla de lado mientras se toman: así la foto del trabajo,
// que es ancho, sale con más resolución.

const jobPhotos = new WeakSet<File>()

/** La foto salió del marco de un trabajo */
export function markJobPhoto(file: File): File {
  jobPhotos.add(file)
  return file
}

export function isJobPhoto(file: File): boolean {
  return jobPhotos.has(file)
}

/** Lo que se agrega al formulario de la lectura: la foto trae un solo trabajo */
export function oneJobField(files: readonly File[]): Record<string, string> {
  return files.length > 0 && files.every(isJobPhoto) ? { oneJob: '1' } : {}
}

type LockableOrientation = ScreenOrientation & {
  lock?: (orientation: 'landscape') => Promise<void>
  unlock?: () => void
}

/**
 * Pone la pantalla de lado (pantalla completa y girada). Hay que llamarla
 * dentro del toque. Si el teléfono no deja, la cámara se usa derecha igual.
 */
export async function enterLandscape(): Promise<boolean> {
  try {
    if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
      await document.documentElement.requestFullscreen({ navigationUI: 'hide' })
    }
    const orientation = screen.orientation as LockableOrientation | undefined
    if (!orientation?.lock) return false
    await orientation.lock('landscape')
    return true
  } catch {
    return false
  }
}

/** Devuelve la pantalla como estaba */
export function leaveLandscape(): void {
  try {
    (screen.orientation as LockableOrientation | undefined)?.unlock?.()
  } catch {
    // sin bloqueo que quitar
  }
  if (document.fullscreenElement) document.exitFullscreen().catch(() => undefined)
}
