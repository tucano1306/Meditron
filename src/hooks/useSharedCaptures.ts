'use client'

import { useCallback, useEffect, useState } from 'react'

// Capturas que llegaron por el menú «Compartir» del teléfono (la del trabajo en
// Driver Anywhere u otra app): el service worker (public/sw.js) las guardó y
// abrió Por Pago con `?shared=`. Se sacan una sola vez, se borran de donde
// estaban y se quita el `?shared` de la dirección (recargar no las vuelve a abrir).

/** Donde las deja el service worker */
const SHARE_CACHE = 'meditron-share'

async function takeSharedFiles(): Promise<File[]> {
  if (typeof caches === 'undefined') return []
  try {
    const cache = await caches.open(SHARE_CACHE)
    const files: File[] = []
    for (const request of await cache.keys()) {
      const response = await cache.match(request)
      if (response) {
        const blob = await response.blob()
        const type = blob.type || response.headers.get('Content-Type') || 'image/jpeg'
        const name = decodeURIComponent(response.headers.get('X-File-Name') ?? '') || `captura-${files.length + 1}.jpg`
        files.push(new File([blob], name, { type }))
      }
      await cache.delete(request)
    }
    return files
  } catch {
    return []
  }
}

/**
 * `files`: null si no se compartió nada; [] si se abrió por «Compartir» pero
 * la captura no llegó (se elige a mano). `ready`: con la sesión abierta (sin
 * ella se va a iniciar sesión y las capturas se quedan guardadas).
 */
export function useSharedCaptures(ready: boolean): { files: File[] | null; clear: () => void } {
  const [files, setFiles] = useState<File[] | null>(null)

  useEffect(() => {
    if (!ready) return
    const url = new URL(window.location.href)
    if (!url.searchParams.has('shared')) return
    url.searchParams.delete('shared')
    window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`)
    // Sin cancelar: en desarrollo el efecto corre dos veces y la segunda ya no ve `?shared`
    void takeSharedFiles().then(setFiles)
  }, [ready])

  const clear = useCallback(() => setFiles(null), [])
  return { files, clear }
}
