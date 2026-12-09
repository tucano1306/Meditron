'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { withParams } from '@/lib/job-page'
import { PERIOD_PAGE_MAX, type PayFilter, type PeriodPage } from '@/lib/pay-period-page'

// Semanas de pago por páginas (ver pay-period-page): primero las más recientes
// y más al pedir `loadMore` (al bajar). Al recargar (un pago, un turno editado)
// se piden de nuevo todas las que ya estaban a la vista, sin volver arriba.

interface State extends PeriodPage {
  /** Compañía y filtro de lo cargado */
  key: string
}

class LoadError extends Error {}

async function fetchPage(url: string): Promise<PeriodPage> {
  const res = await fetch(url)
  const json = await res.json()
  if (!json.success) throw new LoadError(json.error || 'No se pudieron cargar las semanas')
  return json.data as PeriodPage
}

const errorText = (error: unknown) => (error instanceof LoadError ? error.message : 'Error de conexión')

export interface PayPeriodPages {
  /** Lo último que llegó, aunque sea de otro filtro: sus cuentas sirven mientras cambia */
  data: PeriodPage | null
  /** Periodos del filtro elegido; null = todavía no llegan */
  periods: PeriodPage['periods'] | null
  hasMore: boolean
  loadingMore: boolean
  /** Falló la última página: se reintenta a mano */
  moreFailed: boolean
  error: string | null
  loadMore: () => void
  reload: () => void
}

export function usePayPeriodPages(companyId: string, filter: PayFilter, pageSize: number, refreshTrigger: number): PayPeriodPages {
  const url = `/api/pay-periods?companyId=${encodeURIComponent(companyId)}`
  const key = `${companyId}:${filter}`
  const [state, setState] = useState<State | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [more, setMore] = useState<{ cursor: string | null; failed: boolean }>({ cursor: null, failed: false })
  const [reloads, setReloads] = useState(0)
  // Cuántos periodos hay a la vista: al recargar se piden los mismos
  const shown = useRef({ key: '', count: 0 })
  // Pedido vigente: lo que llegue de uno anterior se ignora
  const request = useRef(0)
  const inflight = useRef<string | null>(null)

  useEffect(() => {
    if (state) shown.current = { key: state.key, count: state.periods.length }
  }, [state])

  useEffect(() => {
    const id = ++request.current
    inflight.current = null
    const limit = shown.current.key === key ? Math.min(PERIOD_PAGE_MAX, Math.max(pageSize, shown.current.count)) : pageSize
    fetchPage(withParams(url, { limit: String(limit), filter }))
      .then(page => {
        if (id !== request.current) return
        setState({ key, ...page })
        setMore({ cursor: null, failed: false })
        setError(null)
      })
      .catch(e => { if (id === request.current) setError(errorText(e)) })
  }, [url, key, filter, pageSize, refreshTrigger, reloads])

  const cursor = state?.key === key ? state.nextCursor : null

  const loadMore = useCallback(() => {
    if (!cursor || inflight.current === cursor) return
    const id = request.current
    inflight.current = cursor
    setMore({ cursor, failed: false })
    fetchPage(withParams(url, { limit: String(pageSize), filter, cursor }))
      .then(page => {
        if (id !== request.current) return
        setState(prev => {
          if (prev?.key !== key || prev.nextCursor !== cursor) return prev
          const seen = new Set(prev.periods.map(p => p.start))
          return { ...prev, ...page, periods: [...prev.periods, ...page.periods.filter(p => !seen.has(p.start))] }
        })
        setMore({ cursor: null, failed: false })
      })
      .catch(() => { if (id === request.current) setMore({ cursor: null, failed: true }) })
      .finally(() => { if (inflight.current === cursor) inflight.current = null })
  }, [url, key, filter, pageSize, cursor])

  const reload = useCallback(() => setReloads(n => n + 1), [])

  return {
    data: state,
    periods: state?.key === key ? state.periods : null,
    hasMore: Boolean(cursor),
    loadingMore: cursor !== null && more.cursor === cursor,
    moreFailed: more.failed,
    error,
    loadMore,
    reload,
  }
}
