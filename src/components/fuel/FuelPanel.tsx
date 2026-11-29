'use client'

import { useEffect, useState } from 'react'
import { ChevronLeft, ChevronRight, Fuel, PenLine, ScanLine } from 'lucide-react'
import { gallonsLabel, monthLabel, pricePerGallonLabel, shiftMonth, type FuelExpense, type FuelSummary, type FuelTotals } from '@/lib/fuel'
import { formatKeyShort } from '@/lib/report-format'
import { formatCurrency, getFloridaDateString } from '@/lib/utils'
import { useFetchData } from '../payment/data'
import { PAY_ACCENT, relativeDayLabel } from '../payment/shared'
import { formatTimeValue } from '../TimeField'
import { FuelSheet, type FuelSheetMode } from './FuelSheet'

// Gasolina: cuánto gastas hoy, esta semana (lunes a domingo) y este mes, y
// los tickets de cada mes. Se escanea el ticket y la app lo lee.

interface FuelData {
  summary: FuelSummary
  month: string
  currentMonth: string
  items: FuelExpense[]
  totals: FuelTotals
}

function Tile({ label, totals, strong = false }: { readonly label: string; readonly totals: FuelTotals | undefined; readonly strong?: boolean }) {
  return (
    <div className={`rounded-xl px-3 py-2.5 ${strong ? 'text-white' : 'bg-white border border-[rgba(55,53,47,0.09)]'}`} style={strong ? { backgroundColor: PAY_ACCENT } : undefined}>
      <div className={`text-[10px] font-semibold uppercase tracking-wide ${strong ? 'text-white/80' : 'text-[#9b9a97]'}`}>{label}</div>
      <div className={`mt-0.5 text-[17px] font-bold tabular-nums ${strong ? '' : 'text-[#37352f]'}`}>{totals ? formatCurrency(totals.total) : '—'}</div>
      <div className={`text-[11px] tabular-nums ${strong ? 'text-white/80' : 'text-[#787774]'}`}>
        {totals && totals.count > 0 ? (totals.gallons > 0 ? gallonsLabel(totals.gallons) : `${totals.count} ${totals.count === 1 ? 'ticket' : 'tickets'}`) : 'Nada'}
      </div>
    </div>
  )
}

function groupByDay(items: readonly FuelExpense[]): { date: string; total: number; items: FuelExpense[] }[] {
  const days = new Map<string, FuelExpense[]>()
  for (const item of items) days.set(item.date, [...(days.get(item.date) ?? []), item])
  return [...days.entries()].map(([date, list]) => ({ date, items: list, total: Math.round(list.reduce((sum, i) => sum + i.total, 0) * 100) / 100 }))
}

export function FuelPanel() {
  const [month, setMonth] = useState<string | null>(null)
  const [refresh, setRefresh] = useState(0)
  const [sheet, setSheet] = useState<FuelSheetMode | null>(null)
  const [toast, setToast] = useState<string | null>(null)
  const { data, loading } = useFetchData<FuelData>(`/api/fuel?r=${refresh}${month ? `&month=${month}` : ''}`)
  const today = getFloridaDateString()
  const shown = data?.month ?? month ?? today.slice(0, 7)
  const isCurrent = data ? data.month === data.currentMonth : true
  const days = data ? groupByDay(data.items) : []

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

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-3 gap-2">
        <Tile label="Hoy" totals={data?.summary.today} />
        <Tile label="Semana" totals={data?.summary.week} />
        <Tile label="Mes" totals={data?.summary.month} strong />
      </div>

      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => setSheet({ kind: 'scan' })}
          className="flex flex-1 items-center justify-center gap-2 rounded-xl py-3 text-[15px] font-semibold text-white active:scale-[0.99] touch-manipulation"
          style={{ backgroundColor: PAY_ACCENT }}
        >
          <ScanLine className="h-5 w-5" /> Escanear ticket
        </button>
        <button
          type="button"
          onClick={() => setSheet({ kind: 'manual' })}
          aria-label="Agregar gasolina a mano"
          className="flex items-center justify-center gap-1.5 rounded-xl border border-[rgba(55,53,47,0.16)] px-4 text-[13px] font-semibold text-[#37352f] hover:bg-[rgba(55,53,47,0.04)] touch-manipulation"
        >
          <PenLine className="h-4 w-4" /> A mano
        </button>
      </div>
      {toast && <p className="text-center text-[12px] font-semibold text-emerald-700 animate-fade-in" role="status">{toast}</p>}

      <section className="rounded-2xl border border-[rgba(55,53,47,0.09)] bg-white">
        <div className="flex items-center gap-2 border-b border-[rgba(55,53,47,0.09)] px-2 py-2">
          <button type="button" onClick={() => setMonth(shiftMonth(shown, -1))} aria-label="Mes anterior" className="rounded-lg p-2 text-[#787774] hover:bg-[rgba(55,53,47,0.06)]">
            <ChevronLeft className="h-4 w-4" />
          </button>
          <div className="min-w-0 flex-1 text-center">
            <div className="text-[14px] font-semibold capitalize text-[#37352f]">{monthLabel(shown)}</div>
            <div className="text-[12px] tabular-nums text-[#787774]">
              {data ? `${formatCurrency(data.totals.total)}${data.totals.gallons > 0 ? ` · ${gallonsLabel(data.totals.gallons)}` : ''}` : '…'}
            </div>
          </div>
          <button type="button" onClick={() => setMonth(shiftMonth(shown, 1))} disabled={isCurrent} aria-label="Mes siguiente" className="rounded-lg p-2 text-[#787774] hover:bg-[rgba(55,53,47,0.06)] disabled:opacity-30">
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>

        {loading && !data ? (
          <div className="space-y-2 p-3">{[0, 1, 2].map(i => <div key={i} className="h-12 animate-pulse rounded-lg bg-[rgba(55,53,47,0.05)]" />)}</div>
        ) : days.length === 0 ? (
          <div className="flex flex-col items-center gap-2 px-4 py-10 text-center">
            <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-[rgba(55,53,47,0.06)] text-[#787774]"><Fuel className="h-5 w-5" /></span>
            <p className="text-[13px] text-[#787774]">{isCurrent ? 'Escanea tu primer ticket y verás aquí lo que gastas.' : 'No hay tickets en este mes.'}</p>
          </div>
        ) : (
          <div className="divide-y divide-[rgba(55,53,47,0.08)]">
            {days.map(day => (
              <div key={day.date}>
                <div className="flex items-center justify-between bg-[rgba(55,53,47,0.02)] px-4 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-[#9b9a97]">
                  <span>{relativeDayLabel(day.date, today, formatKeyShort(day.date))}</span>
                  <span className="tabular-nums">{formatCurrency(day.total)}</span>
                </div>
                {day.items.map(item => (
                  <button key={item.id} type="button" onClick={() => setSheet({ kind: 'edit', expense: item })} className="flex w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-[rgba(55,53,47,0.03)] touch-manipulation">
                    <span className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-lg bg-[rgba(46,117,204,0.08)]" style={{ color: PAY_ACCENT }}>
                      <Fuel className="h-4 w-4" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[14px] font-semibold text-[#37352f]">{item.station || 'Gasolina'}</span>
                      <span className="block truncate text-[12px] tabular-nums text-[#787774]">
                        {[item.time ? formatTimeValue(item.time) : null, item.gallons !== null ? gallonsLabel(item.gallons) : null, item.pricePerGallon !== null ? pricePerGallonLabel(item.pricePerGallon) : null].filter(Boolean).join(' · ') || item.fuelType || 'Sin detalles'}
                      </span>
                    </span>
                    <span className="flex-shrink-0 text-[15px] font-bold tabular-nums text-[#37352f]">{formatCurrency(item.total)}</span>
                  </button>
                ))}
              </div>
            ))}
          </div>
        )}
      </section>

      {sheet && <FuelSheet key={sheet.kind === 'edit' ? sheet.expense.id : sheet.kind} mode={sheet} onClose={() => setSheet(null)} onSaved={saved} />}
    </div>
  )
}
