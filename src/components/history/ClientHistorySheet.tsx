'use client'

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Banknote, Home, RotateCw } from 'lucide-react'
import { BottomSheet } from '@/components/ui/BottomSheet'
import { RepeatStars } from '@/components/ui/RepeatStars'
import { explodeTip } from '@/components/ui/tip-explosion'
import { tripsLabel, type ClientHistory, type ClientHistoryVisit, type HistoryTarget } from '@/lib/client-history'
import { formatHM } from '@/lib/display'
import { formatTime12 } from '@/lib/report-format'
import { formatCurrency, formatDateInFlorida } from '@/lib/utils'

// Todos los viajes de un cliente que repites en la misma compañía, contando el
// de la tarjeta que se tocó («Este viaje»), con lo que te dio de propina en cada
// uno (ver client-history). Si te ha dado propina, arriba va el total con su
// explosión y se pueden ver solo esos viajes.

type Load = { readonly state: 'loading' } | { readonly state: 'error' } | { readonly state: 'ready'; readonly history: ClientHistory }

/** Espera a que la hoja termine de subir para explotar en su lugar */
const EXPLODE_AFTER_MS = 380

function dateOf(iso: string): string {
  const sameYear = new Date(iso).getFullYear() === new Date().getFullYear()
  return formatDateInFlorida(iso, { weekday: 'short', day: 'numeric', month: 'short', ...(sameYear ? {} : { year: 'numeric' }) })
}

export function ClientHistorySheet({ target, onClose }: { readonly target: HistoryTarget; readonly onClose: () => void }) {
  const [load, setLoad] = useState<Load>({ state: 'loading' })
  const [attempt, setAttempt] = useState(0)
  const [onlyTips, setOnlyTips] = useState(false)

  useEffect(() => {
    let alive = true
    const query = `${target.kind === 'job' ? 'job' : 'upcoming'}=${encodeURIComponent(target.id)}`
    fetch(`/api/client-history?${query}`, { cache: 'no-store' })
      .then(async response => {
        const body = (await response.json()) as { success?: boolean; data?: ClientHistory }
        if (alive) setLoad(response.ok && body.success && body.data ? { state: 'ready', history: body.data } : { state: 'error' })
      })
      .catch(() => {
        if (alive) setLoad({ state: 'error' })
      })
    return () => {
      alive = false
    }
  }, [target.kind, target.id, attempt])

  const retry = () => {
    setLoad({ state: 'loading' })
    setAttempt(n => n + 1)
  }
  const history = load.state === 'ready' ? load.history : null
  return (
    <BottomSheet
      title={history?.name || 'Cliente repetido'}
      subtitle={['Historial del cliente', history?.companyName].filter(Boolean).join(' · ')}
      onClose={onClose}
      stacked
    >
      {load.state === 'loading' && <Loading />}
      {load.state === 'error' && <LoadError onRetry={retry} />}
      {history && <HistoryBody history={history} onlyTips={onlyTips} onFilter={setOnlyTips} />}
    </BottomSheet>
  )
}

function HistoryBody({ history, onlyTips, onFilter }: { readonly history: ClientHistory; readonly onlyTips: boolean; readonly onFilter: (only: boolean) => void }) {
  const shown = onlyTips ? history.visits.filter(visit => visit.tip > 0) : history.visits
  const canFilter = history.tips > 0 && history.tips < history.visits.length
  return (
    <div className="space-y-4" data-client-history="">
      {history.tips > 0 ? <TipSummary history={history} /> : <PlainSummary history={history} />}
      {canFilter && (
        <div role="group" aria-label="Qué viajes" className="flex gap-2">
          <FilterChip active={!onlyTips} onClick={() => onFilter(false)}>{`Todos (${history.visits.length})`}</FilterChip>
          <FilterChip active={onlyTips} onClick={() => onFilter(true)}>{`Con propina (${history.tips})`}</FilterChip>
        </div>
      )}
      {shown.length === 0 ? (
        <p className="py-4 text-center text-[14px] text-ink-2">Todavía no hay viajes con este cliente.</p>
      ) : (
        <ol className="space-y-2.5">
          {shown.map(visit => <VisitRow key={visit.id} visit={visit} />)}
        </ol>
      )}
      <p className="text-center text-[12px] text-ink-3">Mismo nombre y apellido, o la misma dirección, solo en esta compañía.</p>
    </div>
  )
}

/** Te ha dado propina: el total en grande, y explota al abrir */
function TipSummary({ history }: { readonly history: ClientHistory }) {
  const totalRef = useRef<HTMLParagraphElement>(null)
  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (totalRef.current) explodeTip(totalRef.current, `+${formatCurrency(history.tipTotal)}`)
    }, EXPLODE_AFTER_MS)
    return () => window.clearTimeout(timer)
  }, [history.tipTotal])
  return (
    <div data-history-tips={history.tips} className="keep-light animate-tip-cheer relative overflow-hidden rounded-2xl bg-gradient-to-br from-emerald-500 via-emerald-600 to-teal-700 p-4 text-white shadow-lg">
      <Banknote className="pointer-events-none absolute -right-4 -top-3 h-28 w-28 rotate-12 text-white/15" aria-hidden />
      <p className="text-[12px] font-bold uppercase tracking-wide text-emerald-100">¡Este cliente da propina!</p>
      <p ref={totalRef} className="mt-0.5 inline-block text-[34px] font-extrabold leading-tight tabular-nums">{formatCurrency(history.tipTotal)}</p>
      <p className="text-[13px] font-medium text-emerald-50">
        {history.trips === 1 ? 'de propina en su viaje' : `en propinas · ${history.tips} de ${history.trips} viajes`}
      </p>
    </div>
  )
}

function PlainSummary({ history }: { readonly history: ClientHistory }) {
  return (
    <div className="flex items-center gap-3 rounded-2xl bg-ink/[0.04] p-4">
      <RepeatStars count={history.trips} size="md" labelled={false} />
      <div className="min-w-0">
        <p className="text-[15px] font-bold text-ink">{tripsLabel(history.trips)}</p>
        <p className="text-[13px] text-ink-2">Sin propina todavía</p>
      </div>
    </div>
  )
}

function FilterChip({ active, onClick, children }: { readonly active: boolean; readonly onClick: () => void; readonly children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`rounded-full px-3.5 py-1.5 text-[13px] font-semibold touch-manipulation ${active ? 'bg-brand text-white' : 'bg-white text-ink ring-1 ring-ink/[0.12]'}`}
    >
      {children}
    </button>
  )
}

function VisitRow({ visit }: { readonly visit: ClientHistoryVisit }) {
  const tipped = visit.tip > 0
  return (
    <li
      data-history-visit={visit.id}
      data-history-current={visit.current ? '' : undefined}
      data-tip={tipped ? visit.tip : undefined}
      className={`flex gap-3 rounded-2xl border p-3 ${tipped ? 'border-emerald-300 bg-emerald-50' : 'border-ink/[0.08] bg-white'} ${visit.current ? 'ring-2 ring-brand/50' : ''}`}
    >
      <div className="w-[74px] flex-shrink-0 text-[12px] leading-snug tabular-nums text-ink-2">
        {visit.at ? (
          <>
            <p className="font-semibold text-ink">{dateOf(visit.at)}</p>
            <p>{formatTime12(visit.at)}</p>
          </>
        ) : (
          <p>Sin hora</p>
        )}
        {visit.seconds !== null && visit.seconds > 0 && <p className="mt-0.5 text-[11px]">{formatHM(visit.seconds)}</p>}
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-1.5">
          {visit.current && <span className="rounded-md bg-brand/[0.12] px-1.5 py-0.5 text-[11px] font-bold text-brand">Este viaje</span>}
          {visit.jobNumber && <span className="rounded-md bg-brand px-1.5 py-0.5 font-mono text-[11px] font-semibold text-white">#{visit.jobNumber}</span>}
          {visit.state === 'upcoming' && <span className="rounded-md bg-sky-100 px-1.5 py-0.5 text-[11px] font-semibold text-sky-700">Próximo</span>}
          {visit.state === 'open' && <span className="rounded-md bg-emerald-100 px-1.5 py-0.5 text-[11px] font-semibold text-emerald-700">En curso</span>}
        </div>
        {visit.byAddress && (
          <p data-history-by-address="" className="mt-1 flex min-w-0 flex-wrap items-center gap-x-1 text-[12px] font-semibold text-amber-700">
            <Home className="h-3.5 w-3.5 flex-shrink-0" aria-hidden />
            <span>Misma dirección</span>
            {visit.byAddress.name && (
              <span className="min-w-0 break-words font-medium text-ink-2 notranslate" translate="no">· {visit.byAddress.name}</span>
            )}
          </p>
        )}
        {(visit.from || visit.to) && (
          <div className="mt-1 space-y-0.5 text-[12px] text-ink-2">
            {visit.from && (
              <p className="flex gap-1.5">
                <span className="font-bold text-emerald-600">PU</span>
                <span className="min-w-0 truncate">{visit.from}</span>
              </p>
            )}
            {visit.to && (
              <p className="flex gap-1.5">
                <span className="font-bold text-rose-600">DO</span>
                <span className="min-w-0 truncate">{visit.to}</span>
              </p>
            )}
          </div>
        )}
      </div>
      <div className="flex flex-shrink-0 flex-col items-end gap-1">
        {visit.earned !== null && <span className="text-[15px] font-bold tabular-nums text-ink">{formatCurrency(visit.earned)}</span>}
        {tipped ? (
          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-600 px-2 py-0.5 text-[11px] font-bold tabular-nums text-white">
            <Banknote className="h-3 w-3" aria-hidden />
            {`+${formatCurrency(visit.tip)}`}
          </span>
        ) : (
          visit.state === 'done' && <span className="text-[11px] text-ink-3">Sin propina</span>
        )}
      </div>
    </li>
  )
}

function Loading() {
  return (
    <div className="space-y-3" aria-busy="true" aria-label="Cargando el historial">
      <div className="h-24 animate-pulse rounded-2xl bg-ink/[0.06]" />
      {[0, 1, 2].map(i => <div key={i} className="h-16 animate-pulse rounded-2xl bg-ink/[0.05]" />)}
    </div>
  )
}

function LoadError({ onRetry }: { readonly onRetry: () => void }) {
  return (
    <div className="space-y-3 py-6 text-center">
      <p className="text-[14px] text-ink-2">No se pudo cargar el historial.</p>
      <button type="button" onClick={onRetry} className="inline-flex items-center gap-1.5 rounded-xl bg-ink/[0.06] px-4 py-2 text-[14px] font-semibold text-ink touch-manipulation">
        <RotateCw className="h-4 w-4" aria-hidden /> Reintentar
      </button>
    </div>
  )
}
