'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { JOB_PAGE_MAX, withParams, type JobPage } from '@/lib/job-page'
import type { JobTotals, PaymentJob } from '@/lib/payment-jobs'

// Trabajos por páginas (ver job-page): primero lo más reciente, y más al pedir
// `loadMore` (al bajar). Mientras llega otra búsqueda conserva la anterior; con
// `scope` (la compañía que se ve) lo de otra compañía nunca se muestra.

interface State {
  url: string | null
  scope: string | undefined
  jobs: PaymentJob[]
  totals: JobTotals | null
  found: number | null
  days: Record<string, JobTotals>
  nextCursor: string | null
  truncated: boolean
  error: boolean
}

const EMPTY: State = { url: null, scope: undefined, jobs: [], totals: null, found: null, days: {}, nextCursor: null, truncated: false, error: false }

async function fetchPage(url: string): Promise<JobPage> {
  const res = await fetch(url)
  const json = await res.json()
  if (!json.success) throw new Error(json.error || 'No se pudo cargar')
  return json.data as JobPage
}

/** La página siguiente pegada a lo que ya hay (sin repetir trabajos) */
function append(prev: State, page: JobPage): State {
  const seen = new Set(prev.jobs.map(job => job.id))
  return {
    ...prev,
    jobs: [...prev.jobs, ...page.jobs.filter(job => !seen.has(job.id))],
    days: { ...prev.days, ...page.days },
    nextCursor: page.nextCursor,
    truncated: prev.truncated || page.truncated,
  }
}

export interface JobPages {
  jobs: PaymentJob[]
  /** Totales de todo lo encontrado */
  totals: JobTotals | null
  /** Trabajos encontrados (los en curso también) */
  found: number | null
  /** Totales del día entero de cada día cargado */
  days: Record<string, JobTotals>
  truncated: boolean
  /** Ya llegó algo de esta compañía */
  loaded: boolean
  /** Está llegando otra búsqueda */
  loading: boolean
  loadingMore: boolean
  /** Falló la última página: se reintenta a mano */
  moreFailed: boolean
  hasMore: boolean
  error: boolean
  loadMore: () => void
  /** Carga todo lo que falta (hasta `max`) y lo devuelve */
  loadAll: (max: number) => Promise<PaymentJob[]>
}

export function useJobPages(url: string | null, pageSize: number, scope?: string): JobPages {
  const [state, setState] = useState<State>(EMPTY)
  const [more, setMore] = useState<{ cursor: string | null; failed: boolean }>({ cursor: null, failed: false })
  // Cursor que se está pidiendo (evita pedir la misma página dos veces)
  const inflight = useRef<string | null>(null)

  useEffect(() => {
    if (!url) return
    let cancelled = false
    fetchPage(withParams(url, { limit: String(pageSize) }))
      .then(page => {
        if (cancelled) return
        inflight.current = null
        setMore({ cursor: null, failed: false })
        setState({ url, scope, ...page, error: false })
      })
      .catch(() => {
        if (!cancelled) setState(prev => ({ ...(prev.scope === scope ? prev : EMPTY), url, scope, nextCursor: null, error: true }))
      })
    return () => { cancelled = true }
  }, [url, scope, pageSize])

  const current = state.url === url
  const cursor = current ? state.nextCursor : null

  const loadMore = useCallback(() => {
    if (!url || !cursor || inflight.current === cursor) return
    inflight.current = cursor
    setMore({ cursor, failed: false })
    fetchPage(withParams(url, { limit: String(pageSize), cursor }))
      .then(page => {
        setState(prev => (prev.url === url && prev.nextCursor === cursor ? append(prev, page) : prev))
        setMore(prev => (prev.cursor === cursor ? { cursor: null, failed: false } : prev))
      })
      .catch(() => setMore(prev => (prev.cursor === cursor ? { cursor: null, failed: true } : prev)))
      .finally(() => { if (inflight.current === cursor) inflight.current = null })
  }, [url, cursor, pageSize])

  const loadAll = useCallback(async (max: number): Promise<PaymentJob[]> => {
    if (!url || !current) return []
    let next: State = state
    while (next.nextCursor && next.jobs.length < max) {
      next = append(next, await fetchPage(withParams(url, { limit: String(JOB_PAGE_MAX), cursor: next.nextCursor })))
    }
    const done = next
    setState(prev => (prev.url === url && prev.nextCursor === state.nextCursor ? done : prev))
    return done.jobs.slice(0, max)
  }, [url, current, state])

  const same = state.scope === scope
  return {
    jobs: same ? state.jobs : [],
    totals: same ? state.totals : null,
    found: same ? state.found : null,
    days: same ? state.days : {},
    truncated: same && state.truncated,
    loaded: same && state.url !== null,
    loading: !current,
    loadingMore: current && more.cursor !== null,
    moreFailed: current && more.failed,
    hasMore: cursor !== null,
    error: same && state.error,
    loadMore,
    loadAll,
  }
}
