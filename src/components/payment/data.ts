'use client'

import { useEffect, useState } from 'react'
import type { JobTotals, PaymentJob } from '@/lib/payment-jobs'

// Datos del modo "Por pago" que piden los paneles.

/**
 * Lo que te paga una forma de pago en el mes (Cómo te pagan): pagos y gastos
 * del viaje, lo que te deben y lo ya cobrado. Sin la propina cash: esa te la
 * da el cliente.
 */
export interface MethodTotals {
  /** La forma de pago (PAYMENT_METHODS) o NO_PAYMENT_METHOD */
  key: string
  owed: number
  /** Lo que falta por cobrar de eso */
  pending: number
  count: number
}

/** Lo ganado con una compañía en el mes */
export interface CompanyTotals {
  id: string
  name: string
  color: string
  perDay: boolean
  /** Pagos + propinas */
  earned: number
  tips: number
  /** Registros */
  count: number
  /** Días distintos trabajados */
  days: number
  seconds: number
  rate: number
  pending: number
}

export interface PaymentSummary {
  today: JobTotals & { date: string }
  week: JobTotals & { start: string; end: string }
  month: JobTotals & { start: string }
  pending: JobTotals & { oldestDate: string | null }
  weekDays: { date: string; earned: number; tips: number; seconds: number; count: number }[]
  weeks: (JobTotals & { start: string; end: string })[]
  byMethod: MethodTotals[]
  byCompany: CompanyTotals[]
  bestJob: PaymentJob | null
}

/**
 * La semana (su lunes) con que abre el Resumen: la que corre o, mientras no
 * tenga trabajos cerrados (un lunes temprano), la última del gráfico que tuvo.
 * Cuenta solo lo que se ve (una compañía o todas).
 */
export function openingWeek(summary: Pick<PaymentSummary, 'week' | 'weeks'>): string {
  if (summary.week.count > 0) return summary.week.start
  const worked = summary.weeks.filter(week => week.start < summary.week.start && week.count > 0)
  return worked.length ? worked[worked.length - 1].start : summary.week.start
}

export interface JobsResult {
  jobs: PaymentJob[]
  totals: JobTotals
  truncated: boolean
}

/**
 * Pide `url` cada vez que cambia; mientras carga conserva el resultado anterior.
 * Con `scope` (la compañía que se está viendo) el resultado de otra compañía
 * nunca se muestra, ni siquiera mientras llega el nuevo.
 */
export function useFetchData<T>(url: string | null, scope?: string): { data: T | null; loading: boolean; error: boolean } {
  const [state, setState] = useState<{ url: string | null; scope: string | undefined; data: T | null; error: boolean }>({ url: null, scope: undefined, data: null, error: false })

  useEffect(() => {
    if (!url) return
    let cancelled = false
    fetch(url)
      .then(res => res.json())
      .then(json => {
        if (!cancelled) setState({ url, scope, data: json.success ? json.data : null, error: !json.success })
      })
      .catch(() => {
        if (!cancelled) setState(prev => ({ url, scope, data: prev.scope === scope ? prev.data : null, error: true }))
      })
    return () => { cancelled = true }
  }, [url, scope])

  const sameScope = state.scope === scope
  return { data: sameScope ? state.data : null, loading: state.url !== url, error: sameScope && state.error }
}

/** Compañía que se ve en Por Pago, para las URLs: `&companyId=…` o nada (todas) */
export function scopeParam(scope: string | null): string {
  return scope ? `&companyId=${encodeURIComponent(scope)}` : ''
}

/** Cambia solo los campos que vienen de un trabajo terminado; devuelve cómo quedó */
export async function patchPaymentJob(id: string, body: Record<string, unknown>): Promise<PaymentJob> {
  const res = await fetch(`/api/payment/jobs/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  const json = await res.json().catch(() => null)
  if (!res.ok || !json?.success) throw new Error(json?.error || 'No se pudo guardar')
  return json.data as PaymentJob
}

/** "YYYY-MM-DD" del día en Florida de un instante */
export function floridaDateKey(iso: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date(iso))
}
