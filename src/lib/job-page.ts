// Lista de trabajos por páginas: la primera trae lo más reciente y los totales de
// todo lo encontrado; las siguientes se piden con el cursor al bajar. Lo
// comparten la API de trabajos y la app.

import type { JobTotals, PaymentJob } from './payment-jobs'

/** Trabajos por página como máximo */
export const JOB_PAGE_MAX = 100
const DEFAULT_PAGE = 30
const CURSOR = /^[A-Za-z0-9_-]{1,64}$/

export interface JobPage {
  jobs: PaymentJob[]
  /** Totales de todo lo encontrado (solo en la primera página) */
  totals: JobTotals | null
  /** Trabajos encontrados, los en curso también (solo en la primera página) */
  found: number | null
  /** Totales del día entero de cada día que sale en la página */
  days: Record<string, JobTotals>
  /** Para pedir la página siguiente; null = no hay más */
  nextCursor: string | null
  /** Con orden por monto o $/h solo se revisa una parte de los trabajos */
  truncated: boolean
}

export interface PageRequest {
  limit: number
  /** Id del último trabajo de la página anterior; null = la primera */
  cursor: string | null
}

/** `?limit=&cursor=` de la URL; null = sin páginas (todo de una vez, como antes) */
export function parsePageRequest(params: URLSearchParams): PageRequest | null {
  const raw = params.get('limit')
  if (raw === null) return null
  const n = Number.parseInt(raw, 10)
  const cursor = params.get('cursor')
  return {
    limit: Number.isFinite(n) ? Math.min(JOB_PAGE_MAX, Math.max(1, n)) : DEFAULT_PAGE,
    cursor: cursor && CURSOR.test(cursor) ? cursor : null,
  }
}

/** La URL con estos parámetros puestos (o cambiados) */
export function withParams(url: string, values: Record<string, string>): string {
  const [path, query = ''] = url.split('?')
  const params = new URLSearchParams(query)
  for (const [key, value] of Object.entries(values)) params.set(key, value)
  return `${path}?${params}`
}
