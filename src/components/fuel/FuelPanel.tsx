'use client'

import { useEffect, useRef, useState } from 'react'
import { ChevronDown, ChevronUp, Fuel, PenLine, ScanLine } from 'lucide-react'
import {
  fuelBalanceNet, fuelRange, gallonsLabel, pricePerGallonLabel, tankLevelLabel,
  type FuelBalance, type FuelExpense, type FuelPeriod, type FuelSummary,
} from '@/lib/fuel'
import { formatKeyShort } from '@/lib/report-format'
import { formatCurrency, getFloridaDateString } from '@/lib/utils'
import { useFetchData } from '../payment/data'
import { relativeDayLabel } from '../payment/shared'
import { formatTimeValue } from '../TimeField'
import { PeriodPicker } from '../PeriodPicker'
import { FuelSheet, type FuelSheetMode } from './FuelSheet'
import { FuelTanks } from './FuelTanks'
import { DayMeterCard } from './DayMeterCard'
import { FUEL_BADGE, FUEL_BUTTON, FUEL_CARD } from './theme'

// Gasolina: cuánto gastas por día, semana (lunes a domingo) y mes (menos lo
// que las compañías te pagan para ella), y los tickets de cada periodo. Se
// escanea el ticket y la app lo lee. De los tickets se ve la última echada;
// las demás, de a varias con «Ver más».

interface FuelData {
  summary: FuelSummary
  period: FuelPeriod
  date: string
  start: string
  end: string
  today: string
  items: FuelExpense[]
  totals: FuelBalance
}

/** Lo que se echó en el periodo: los galones (o los tickets, si no traen galones) */
function boughtText(balance: FuelBalance): string {
  if (balance.count === 0) return 'Sin tickets'
  return balance.gallons > 0 ? gallonsLabel(balance.gallons) : `${balance.count} ${balance.count === 1 ? 'ticket' : 'tickets'}`
}

function Tile({ label, balance, active, onClick }: {
  readonly label: string
  readonly balance: FuelBalance | undefined
  readonly active: boolean
  readonly onClick: () => void
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`rounded-xl px-3 py-2.5 text-left transition-colors touch-manipulation ${active ? FUEL_BUTTON : 'border border-ink/[0.06] bg-white shadow-sm hover:bg-ink/[0.03]'}`}
    >
      <div className={`text-[10px] font-semibold uppercase tracking-wide ${active ? 'text-white/80' : 'text-ink-3'}`}>{label}</div>
      <div className={`mt-0.5 text-[17px] font-bold tabular-nums ${active ? '' : 'text-ink'}`}>{balance ? formatCurrency(fuelBalanceNet(balance).net) : '—'}</div>
      <div className={`truncate text-[11px] tabular-nums ${active ? 'text-white/80' : 'text-ink-2'}`}>{balance ? boughtText(balance) : '…'}</div>
    </button>
  )
}

/** Una de las dos partes del gasto real, sobre la portada naranja */
function BalancePart({ label, amount, sub }: { readonly label: string; readonly amount: string; readonly sub: string }) {
  return (
    <div className="min-w-0 rounded-xl bg-white/[0.16] px-3 py-2 ring-1 ring-white/25">
      <div className="truncate text-[10px] font-semibold uppercase tracking-wide text-white/80">{label}</div>
      <div className="truncate text-[17px] font-bold leading-tight tabular-nums">{amount}</div>
      <div className="truncate text-[11px] tabular-nums text-white/80">{sub}</div>
    </div>
  )
}

/** Lo gastado en gasolina en el periodo elegido (menos lo que te pagan para ella), en grande */
function Balance({ totals }: { readonly totals: FuelBalance }) {
  const { fuelBack, net } = fuelBalanceNet(totals)
  return (
    <div className="space-y-2">
      <div className="card-night relative overflow-hidden rounded-2xl p-4">
        <div className="flex items-center gap-2 text-[12px] font-semibold uppercase tracking-wider text-white/90">
          <span className="flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-full bg-white/20"><Fuel className="h-3.5 w-3.5" /></span>
          <span className="min-w-0 truncate">{fuelBack > 0 ? 'Gasto real' : 'Gasolina'}</span>
        </div>
        <div className="mt-3 truncate text-[40px] font-extrabold leading-none tracking-tight tabular-nums">{formatCurrency(net)}</div>
        <div className="mt-1.5 truncate text-[12px] tabular-nums text-white/85">
          {fuelBack > 0 ? 'Lo que salió de tu bolsillo' : boughtText(totals)}
        </div>
        {fuelBack > 0 && (
          <div className="mt-3 grid grid-cols-2 gap-2">
            <BalancePart label="Gastaste" amount={formatCurrency(totals.total)} sub={boughtText(totals)} />
            <BalancePart label="Te cubrieron" amount={`−${formatCurrency(fuelBack)}`} sub="Fuel Surcharge y TMP" />
          </div>
        )}
      </div>
      {fuelBack > 0 && (
        <p className="text-[12px] text-ink-2">
          Las compañías te pagaron <b className="text-emerald-700">{formatCurrency(totals.fuelBack)}</b> para gasolina (Fuel Surcharge y TMP Fuel){totals.fuelBack > fuelBack ? `; ${formatCurrency(fuelBack)} cubren lo que gastaste y el resto cuenta como ganancia` : ': se resta de lo que gastaste'}.
        </p>
      )}
    </div>
  )
}

/**
 * Los tickets que se ven, por día. El total de cada día es lo que echaste en
 * todo ese día (`all`), aunque todavía no se vean todos sus tickets.
 */
function groupByDay(shown: readonly FuelExpense[], all: readonly FuelExpense[]): { date: string; total: number; items: FuelExpense[] }[] {
  const totals = new Map<string, number>()
  for (const item of all) totals.set(item.date, (totals.get(item.date) ?? 0) + item.total)
  const days = new Map<string, FuelExpense[]>()
  for (const item of shown) days.set(item.date, [...(days.get(item.date) ?? []), item])
  return [...days.entries()].map(([date, list]) => ({ date, items: list, total: Math.round((totals.get(date) ?? 0) * 100) / 100 }))
}

/** Al abrir se ve solo la última echada; cada «Ver más» muestra estas más */
const FIRST_SHOWN = 1
const PAGE_SIZE = 5
const PAGE_BUTTON = 'inline-flex items-center gap-1.5 rounded-xl border border-ink/[0.16] bg-white px-4 py-2 text-[13px] font-semibold text-ink shadow-sm hover:bg-ink/[0.04] touch-manipulation'

interface FuelPanelProps {
  /** Alguna compañía registra el Trip del día (opción de la compañía) */
  readonly tripMeter?: boolean
  /** Se guardó una lectura del Trip del día (el recordatorio de arriba se pone al día) */
  readonly onMeterChanged?: () => void
  /** Se corrigió (o borró) un trabajo abierto desde la gasolina por trabajo */
  readonly onJobChanged?: (message: string) => void
}

export function FuelPanel({ tripMeter = false, onMeterChanged, onJobChanged }: FuelPanelProps = {}) {
  const today = getFloridaDateString()
  const [period, setPeriod] = useState<FuelPeriod>('month')
  /** Un día dentro del periodo que se ve (null: el periodo de hoy) */
  const [day, setDay] = useState<string | null>(null)
  const [refresh, setRefresh] = useState(0)
  const [sheet, setSheet] = useState<FuelSheetMode | null>(null)
  const [toast, setToast] = useState<string | null>(null)
  const anchor = day ?? today
  const { data, loading } = useFetchData<FuelData>(`/api/fuel?r=${refresh}&period=${period}&date=${anchor}`)
  const range = fuelRange(period, anchor)
  const isCurrent = range.start <= today && today <= range.end
  // Los tickets (del más nuevo al más viejo): la última echada y, con «Ver más»,
  // las demás de a PAGE_SIZE. Al cambiar de periodo vuelve a verse solo la última
  const listKey = `${period}:${anchor}`
  const [shown, setShown] = useState({ key: listKey, count: FIRST_SHOWN })
  const shownCount = shown.key === listKey ? shown.count : FIRST_SHOWN
  const listRef = useRef<HTMLDivElement>(null)
  const items = data?.items ?? []
  const visible = items.slice(0, shownCount)
  const hidden = items.length - visible.length
  const days = groupByDay(visible, items)
  const showMore = () => setShown({ key: listKey, count: shownCount + PAGE_SIZE })
  const showLast = () => {
    setShown({ key: listKey, count: FIRST_SHOWN })
    listRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
  }

  useEffect(() => {
    if (!toast) return
    const id = setTimeout(() => setToast(null), 4000)
    return () => clearTimeout(id)
  }, [toast])

  const saved = (message: string) => {
    setSheet(null)
    setRefresh(r => r + 1)
    setToast(message)
  }
  const show = (next: FuelPeriod, at: string | null) => {
    setPeriod(next)
    setDay(at)
  }

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-3 gap-2">
        <Tile label="Hoy" balance={data?.summary.today} active={period === 'day' && isCurrent} onClick={() => show('day', null)} />
        <Tile label="Semana" balance={data?.summary.week} active={period === 'week' && isCurrent} onClick={() => show('week', null)} />
        <Tile label="Mes" balance={data?.summary.month} active={period === 'month' && isCurrent} onClick={() => show('month', null)} />
      </div>

      <div className="flex gap-2">
        <button
          type="button"
          data-guide="fuel-scan"
          onClick={() => setSheet({ kind: 'scan' })}
          className={`flex flex-1 items-center justify-center gap-2 rounded-xl py-3 text-[15px] font-semibold active:scale-[0.99] touch-manipulation ${FUEL_BUTTON}`}
        >
          <ScanLine className="h-5 w-5" /> Escanear ticket
        </button>
        <button
          type="button"
          onClick={() => setSheet({ kind: 'manual' })}
          aria-label="Agregar gasolina a mano"
          className="flex items-center justify-center gap-1.5 rounded-xl border border-ink/[0.1] bg-white px-4 text-[13px] font-semibold text-ink shadow-sm hover:bg-ink/[0.04] touch-manipulation"
        >
          <PenLine className="h-4 w-4" /> A mano
        </button>
      </div>
      {toast && <p className="text-center text-[12px] font-semibold text-emerald-700 animate-fade-in" role="status">{toast}</p>}

      {/* Trip del tablero de la jornada (si alguna compañía lo registra): reparte mejor la gasolina del día */}
      {tripMeter && <DayMeterCard today={today} onChanged={message => { setRefresh(r => r + 1); setToast(message); onMeterChanged?.() }} />}

      <section className={FUEL_CARD}>
        <div className="space-y-3 border-b border-ink/[0.08] p-3">
          <PeriodPicker label="Ver el gasto por" period={period} anchor={anchor} today={today} onPeriodChange={setPeriod} onDayChange={setDay} />
          {data ? <Balance totals={data.totals} /> : <div className="h-20 animate-pulse rounded-xl bg-ink/[0.05]" />}
        </div>

        {loading && !data ? (
          <div className="space-y-2 p-3">{[0, 1, 2].map(i => <div key={i} className="h-12 animate-pulse rounded-lg bg-ink/[0.05]" />)}</div>
        ) : days.length === 0 ? (
          <div className="flex flex-col items-center gap-2 px-4 py-10 text-center">
            <span className={`h-11 w-11 ${FUEL_BADGE}`}><Fuel className="h-5 w-5" /></span>
            <p className="text-[13px] text-ink-2">{isCurrent && period === 'month' ? 'Escanea tu primer ticket y verás aquí lo que gastas.' : 'No hay tickets en estas fechas.'}</p>
          </div>
        ) : (
          <>
            <div ref={listRef} className="scroll-mt-20 divide-y divide-ink/[0.08]">
              {days.map(group => (
                <div key={group.date}>
                  <div className="flex items-center justify-between bg-ink/[0.02] px-4 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-ink-3">
                    <span>{relativeDayLabel(group.date, today, formatKeyShort(group.date))}</span>
                    <span className="tabular-nums">{formatCurrency(group.total)}</span>
                  </div>
                  {group.items.map(item => (
                    <button key={item.id} type="button" onClick={() => setSheet({ kind: 'edit', expense: item })} className="flex w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-ink/[0.03] touch-manipulation">
                      <span className={`h-9 w-9 ${FUEL_BADGE}`}>
                        <Fuel className="h-4 w-4" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[14px] font-semibold text-ink">{item.station || 'Gasolina'}</span>
                        <span className="block truncate text-[12px] tabular-nums text-ink-2">
                          {[item.fullTank ? 'Lleno' : `A medias${item.tankLevel !== null ? `, aguja en ${tankLevelLabel(item.tankLevel)}` : ''}`, item.time ? formatTimeValue(item.time) : null, item.gallons !== null ? gallonsLabel(item.gallons) : null, item.pricePerGallon !== null ? pricePerGallonLabel(item.pricePerGallon) : null].filter(Boolean).join(' · ')}
                        </span>
                      </span>
                      <span className="flex-shrink-0 text-[15px] font-bold tabular-nums text-ink">{formatCurrency(item.total)}</span>
                    </button>
                  ))}
                </div>
              ))}
            </div>
            {/* La última echada se ve sola; las demás, de a PAGE_SIZE */}
            {items.length > FIRST_SHOWN && (
              <div className="flex flex-col items-center gap-2 border-t border-ink/[0.08] px-4 py-3">
                <span className="text-[12px] tabular-nums text-ink-2">{visible.length} de {items.length} echadas</span>
                <div className="flex flex-wrap justify-center gap-2">
                  {hidden > 0 && (
                    <button type="button" onClick={showMore} className={PAGE_BUTTON}>
                      <ChevronDown className="h-4 w-4" /> Ver {Math.min(PAGE_SIZE, hidden)} más
                    </button>
                  )}
                  {shownCount > FIRST_SHOWN && (
                    <button type="button" onClick={showLast} className={PAGE_BUTTON}>
                      <ChevronUp className="h-4 w-4" /> Ver solo la última
                    </button>
                  )}
                </div>
              </div>
            )}
          </>
        )}
      </section>

      <FuelTanks period={period} date={anchor} refresh={refresh} onJobChanged={onJobChanged} />

      {sheet && <FuelSheet key={sheet.kind === 'edit' ? sheet.expense.id : sheet.kind} mode={sheet} onClose={() => setSheet(null)} onSaved={saved} />}
    </div>
  )
}
