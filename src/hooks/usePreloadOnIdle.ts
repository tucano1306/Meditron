'use client'

import { useEffect } from 'react'

// Baja de a uno, cuando el teléfono queda libre, el código de las pestañas y
// hojas que se cargan aparte: la pantalla abre rápido y al tocarlas ya está.

type Loader = () => Promise<unknown>

interface IdleWindow {
  requestIdleCallback?: (callback: () => void, options?: { timeout: number }) => number
  cancelIdleCallback?: (id: number) => void
}

/** `loaders` debe ser fijo (definido fuera del componente) */
export function usePreloadOnIdle(loaders: readonly Loader[]): void {
  useEffect(() => {
    let cancelled = false
    const run = async () => {
      for (const load of loaders) {
        if (cancelled) return
        // Sin conexión no pasa nada: se baja al abrirla
        await load().catch(() => undefined)
      }
    }
    const idle = window as Window & IdleWindow
    if (idle.requestIdleCallback && idle.cancelIdleCallback) {
      const id = idle.requestIdleCallback(() => void run(), { timeout: 4000 })
      return () => { cancelled = true; idle.cancelIdleCallback?.(id) }
    }
    const id = window.setTimeout(() => void run(), 2000)
    return () => { cancelled = true; window.clearTimeout(id) }
  }, [loaders])
}
