'use client'

import { useEffect, useState } from 'react'
import { RefreshCw, X } from 'lucide-react'

// La app que quedó abierta en el teléfono sigue con la versión anterior aunque
// se publique una nueva. Al volver a la app (y cada rato) se pregunta cuál está
// publicada y, si cambió, se ofrece actualizar con un toque. No recarga sola:
// se perdería lo que se esté escribiendo (p. ej. al volver del GPS).

const CURRENT_VERSION = process.env.NEXT_PUBLIC_APP_VERSION ?? 'dev'
const CHECK_EVERY_MS = 10 * 60 * 1000
/** Al cambiar de app llegan varios eventos juntos: una consulta basta */
const MIN_GAP_MS = 30 * 1000

// Compartido entre pantallas: al navegar el aviso sigue ahí
let newVersionFound = false
let lastCheck = 0

async function publishedVersion(): Promise<string | null> {
  try {
    const res = await fetch('/api/version', { cache: 'no-store' })
    if (!res.ok) return null
    const json: unknown = await res.json()
    const version = (json as { version?: unknown } | null)?.version
    return typeof version === 'string' && version ? version : null
  } catch {
    return null
  }
}

/** Franja bajo la barra superior: "Hay una versión nueva · Actualizar" */
export function AppUpdateNotice() {
  const [available, setAvailable] = useState(() => newVersionFound)
  const [dismissed, setDismissed] = useState(false)

  useEffect(() => {
    let active = true
    // Recién cargada ya es la última: se empieza a contar desde ahora
    if (lastCheck === 0) lastCheck = Date.now()

    const check = async () => {
      if (document.visibilityState !== 'visible') return
      if (newVersionFound) {
        // "Ahora no" dura hasta la próxima vez que vuelve a la app
        setAvailable(true)
        setDismissed(false)
        return
      }
      const now = Date.now()
      if (now - lastCheck < MIN_GAP_MS) return
      lastCheck = now
      const version = await publishedVersion()
      if (!active || !version || version === CURRENT_VERSION) return
      newVersionFound = true
      setAvailable(true)
      setDismissed(false)
    }

    const onReturn = () => { void check() }
    document.addEventListener('visibilitychange', onReturn)
    globalThis.addEventListener('focus', onReturn)
    globalThis.addEventListener('pageshow', onReturn)
    const id = setInterval(onReturn, CHECK_EVERY_MS)
    return () => {
      active = false
      document.removeEventListener('visibilitychange', onReturn)
      globalThis.removeEventListener('focus', onReturn)
      globalThis.removeEventListener('pageshow', onReturn)
      clearInterval(id)
    }
  }, [])

  if (!available || dismissed) return null

  return (
    <div role="status" className="animate-fade-in border-t border-emerald-100 bg-emerald-50">
      <div className="mx-auto flex max-w-3xl items-center gap-2 px-4 py-1.5">
        <RefreshCw className="h-3.5 w-3.5 flex-shrink-0 text-emerald-700" />
        <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-emerald-900">Hay una versión nueva de la app</span>
        <button
          type="button"
          onClick={() => globalThis.location.reload()}
          className="flex-shrink-0 rounded-full bg-emerald-600 px-3 py-1 text-[12px] font-semibold text-white transition-colors hover:bg-emerald-700 touch-manipulation"
        >
          Actualizar
        </button>
        <button
          type="button"
          onClick={() => setDismissed(true)}
          aria-label="Ahora no"
          title="Ahora no"
          className="-mr-1 flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-full text-emerald-700/70 transition-colors hover:bg-emerald-100 hover:text-emerald-900 touch-manipulation"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  )
}
