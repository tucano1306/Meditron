'use client'

import { useEffect, useRef } from 'react'
import { Loader2, RotateCw } from 'lucide-react'

// Final de una lista por páginas: pide más solo cuando se acerca a la pantalla
// (scroll infinito) y deja un botón por si el teléfono no avisa o falló la carga.

interface LoadMoreProps {
  readonly hasMore: boolean
  readonly loading: boolean
  /** Falló la última carga: no se reintenta sola */
  readonly failed?: boolean
  /** Cuántos hay cargados: al cambiar se vuelve a mirar si sigue a la vista */
  readonly count: number
  readonly onLoadMore: () => void
  readonly label?: string
}

export function LoadMore({ hasMore, loading, failed = false, count, onLoadMore, label = 'Ver más' }: LoadMoreProps) {
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const node = ref.current
    if (!node || !hasMore || loading || failed || typeof IntersectionObserver === 'undefined') return
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) onLoadMore()
    }, { rootMargin: '0px 0px 600px 0px' })
    observer.observe(node)
    return () => observer.disconnect()
  }, [hasMore, loading, failed, count, onLoadMore])

  if (!hasMore) return null
  return (
    <div ref={ref} className="flex justify-center py-2">
      {loading ? (
        <Loader2 className="h-5 w-5 animate-spin text-[#9b9a97]" aria-label="Cargando más" />
      ) : (
        <button
          type="button"
          onClick={onLoadMore}
          className="inline-flex items-center gap-1.5 rounded-xl border border-[rgba(55,53,47,0.16)] bg-white px-4 py-2 text-[13px] font-semibold text-[#37352f] hover:bg-[rgba(55,53,47,0.04)] touch-manipulation"
        >
          {failed && <RotateCw className="h-3.5 w-3.5" />}
          {failed ? 'No se pudo cargar · Reintentar' : label}
        </button>
      )}
    </div>
  )
}
