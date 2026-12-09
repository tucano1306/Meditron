// Semanas de pago por páginas: la primera trae los periodos más recientes y
// las cuentas de todos (por cobrar, pagados); las siguientes se piden con el
// cursor al bajar. Sin Prisma: lo comparten la API y la app.

import type { PayPeriodSummary } from './pay-periods'
import { weekPayStatus } from './week-payments'
import { isDateKey } from './input'

/** Filtro de la lista de semanas según si ya se cobraron */
export type PayFilter = 'all' | 'owed' | 'paid'

/** Periodos por página como máximo */
export const PERIOD_PAGE_MAX = 100
const DEFAULT_PAGE = 8
const FILTERS: readonly PayFilter[] = ['all', 'owed', 'paid']

/** Lo justo de un periodo por cobrar para marcar varios como pagados */
export type OwedPeriod = Pick<PayPeriodSummary, 'start' | 'end' | 'totalPay'>

export interface PeriodPage {
  /** Periodos de esta página, del más reciente al más antiguo */
  periods: PayPeriodSummary[]
  /** Para pedir la página siguiente (inicio del último periodo); null = no hay más */
  nextCursor: string | null
  /** Periodos terminados sin ningún pago (de todos, no solo de la página) */
  owedCount: number
  /** Periodos con pago anotado */
  paidCount: number
  /** Lo que falta cobrar de los periodos sin pago */
  owedTotal: number
  /** Todos los periodos por cobrar, del más reciente al más antiguo */
  owed: OwedPeriod[]
}

export interface PeriodPageRequest {
  limit: number
  /** Inicio del último periodo de la página anterior; null = la primera */
  cursor: string | null
  filter: PayFilter
}

// "Por cobrar" son los periodos sin ningún pago, como el aviso "te debe": lo
// pagado de menos en un periodo que sí tiene pago no cuenta
export function isPeriodOwed(period: PayPeriodSummary, today: string): boolean {
  return weekPayStatus(period, today).state === 'owed'
}

export function isPeriodPaid(period: PayPeriodSummary, today: string): boolean {
  return ['paid', 'short', 'over'].includes(weekPayStatus(period, today).state)
}

function matches(period: PayPeriodSummary, filter: PayFilter, today: string): boolean {
  if (filter === 'owed') return isPeriodOwed(period, today)
  if (filter === 'paid') return isPeriodPaid(period, today)
  return true
}

/** `?limit=&cursor=&filter=` de la URL; null = sin páginas (todo de una vez, como antes) */
export function parsePeriodPageRequest(params: URLSearchParams): PeriodPageRequest | null {
  const raw = params.get('limit')
  if (raw === null) return null
  const n = Number.parseInt(raw, 10)
  const cursor = params.get('cursor')
  const filter = params.get('filter') as PayFilter | null
  return {
    limit: Number.isFinite(n) ? Math.min(PERIOD_PAGE_MAX, Math.max(1, n)) : DEFAULT_PAGE,
    cursor: isDateKey(cursor) ? cursor : null,
    filter: filter && FILTERS.includes(filter) ? filter : 'all',
  }
}

/** Una página de los periodos (que vienen del más reciente al más antiguo) con las cuentas de todos */
export function pagePeriods(periods: PayPeriodSummary[], request: PeriodPageRequest, today: string): PeriodPage {
  const owedPeriods = periods.filter(p => isPeriodOwed(p, today))
  const rest = periods.filter(p => (request.cursor === null || p.start < request.cursor) && matches(p, request.filter, today))
  const page = rest.slice(0, request.limit)
  return {
    periods: page,
    nextCursor: rest.length > page.length ? page[page.length - 1].start : null,
    owedCount: owedPeriods.length,
    paidCount: periods.filter(p => isPeriodPaid(p, today)).length,
    owedTotal: owedPeriods.reduce((sum, p) => sum + weekPayStatus(p, today).unpaid, 0),
    owed: owedPeriods.map(({ start, end, totalPay }) => ({ start, end, totalPay })),
  }
}
