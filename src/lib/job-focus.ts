'use client'

import { useEffect, useEffectEvent, useState } from 'react'

// «Ver trabajo» en el pantallazo de un aviso (JobAlertScreen): la pantalla de
// su compañía (Por Pago o Por Hora) abre ese trabajo de Próximos. Si ya está
// abierta, ahí mismo y sin recargarla; si no, se abre con ?job= y lo lee al
// cargar.

export interface JobFocus {
  /** El número del trabajo (uno por usuario); null: toda la lista de Próximos (aviso de varios) */
  readonly job: string | null
  /** La compañía del aviso: la pantalla elige esa, así el trabajo nunca se ve en otra */
  readonly company: string | null
  /** Cambia con cada pedido, aunque sea el mismo trabajo */
  readonly nonce: number
}

interface FocusDetail {
  readonly job: string | null
  readonly company: string | null
}

const FOCUS_EVENT = 'meditron:job-focus'
const JOB_PARAM = 'job'
const LIST_PARAM = 'jobs'
/** Si el trabajo no aparece en este rato (ya empezado o descartado), se deja de esperar */
const FOCUS_FOR_MS = 15_000

let lastNonce = 0

/** La dirección sin el pedido (al recargar no se abre otra vez) */
function withoutFocus(url: URL): string {
  url.searchParams.delete(JOB_PARAM)
  url.searchParams.delete(LIST_PARAM)
  return `${url.pathname}${url.search}${url.hash}`
}

/** «Ver trabajo»: la pantalla del aviso con ese trabajo abierto (`job` null: la lista de Próximos) */
export function openJobScreen(url: string, job: string | null): void {
  const target = new URL(url, globalThis.location.origin)
  if (target.origin !== globalThis.location.origin) return
  if (target.pathname === globalThis.location.pathname) {
    // Ya estás en su pantalla: la compañía y el trabajo cambian ahí mismo
    const company = target.searchParams.get('company')
    globalThis.history.replaceState(globalThis.history.state, '', withoutFocus(target))
    globalThis.dispatchEvent(new CustomEvent<FocusDetail>(FOCUS_EVENT, { detail: { job, company } }))
    return
  }
  target.searchParams.delete(JOB_PARAM)
  target.searchParams.delete(LIST_PARAM)
  if (job) target.searchParams.set(JOB_PARAM, job)
  else target.searchParams.set(LIST_PARAM, '1')
  globalThis.location.assign(target.href)
}

/** El pedido con el que se abrió la pantalla (?job= o ?jobs=1) */
function focusFromUrl(): JobFocus | null {
  if (typeof window === 'undefined') return null
  const params = new URLSearchParams(globalThis.location.search)
  const job = params.get(JOB_PARAM)?.trim().slice(0, 60) || null
  if (!job && params.get(LIST_PARAM) !== '1') return null
  lastNonce += 1
  return { job, company: params.get('company'), nonce: lastNonce }
}

/**
 * En Por Pago y Por Hora: el trabajo que pidió ver el pantallazo, al abrir la
 * pantalla o con ella abierta. Vale unos segundos: si no aparece, nada se abre
 * solo más tarde. Con la pantalla abierta, `onCompany` elige antes la compañía
 * del aviso (al abrirla, la elige su ?company= como siempre).
 */
export function useJobFocus(onCompany: (company: string) => void): JobFocus | null {
  const [focus, setFocus] = useState<JobFocus | null>(focusFromUrl)
  const chooseCompany = useEffectEvent(onCompany)

  useEffect(() => {
    const url = new URL(globalThis.location.href)
    if (url.searchParams.has(JOB_PARAM) || url.searchParams.has(LIST_PARAM)) {
      globalThis.history.replaceState(globalThis.history.state, '', withoutFocus(url))
    }
    const onFocus = (event: Event) => {
      const detail = (event as CustomEvent<FocusDetail>).detail
      if (detail?.company) chooseCompany(detail.company)
      lastNonce += 1
      setFocus({ job: detail?.job ?? null, company: detail?.company ?? null, nonce: lastNonce })
    }
    globalThis.addEventListener(FOCUS_EVENT, onFocus)
    return () => globalThis.removeEventListener(FOCUS_EVENT, onFocus)
  }, [])

  useEffect(() => {
    if (!focus) return
    const id = setTimeout(() => setFocus(now => (now?.nonce === focus.nonce ? null : now)), FOCUS_FOR_MS)
    return () => clearTimeout(id)
  }, [focus])

  return focus
}
