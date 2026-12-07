'use client'

import { useEffect, useState } from 'react'
import { Fuel, PenLine, ScanLine } from 'lucide-react'
import {
  fuelBalanceNet, fuelRange, gallonsLabel, pricePerGallonLabel, tankLevelLabel, tipsParam,
  type FuelBalance, type FuelExpense, type FuelPeriod, type FuelSummary,
} from '@/lib/fuel'
import { useTipsView } from '@/hooks/useTipsView'
import { formatKeyShort } from '@/lib/report-format'
import { formatCurrency, getFloridaDateString } from '@/lib/utils'
import { useFetchData } from '../payment/data'
import { PAY_ACCENT, relativeDayLabel } from '../payment/shared'
import { formatTimeValue } from '../TimeField'
import { PeriodPicker } from '../PeriodPicker'
import { FuelSheet, type FuelSheetMode } from './FuelSheet'
import { FuelTanks } from './FuelTanks'
import { DayMeterCard } from './DayMeterCard'

// Gasolina: cuánto gastas por día, semana (lunes a domingo) y mes, y los
// tickets de cada periodo; abajo, frente a lo que ganas (Por Pago y Por Hora,
// con o sin la propina cash según la vista de la app). Se escanea el ticket y
// la app lo lee.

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
      className={`rounded-xl px-3 py-2.5 text-left transition-colors touch-manipulation ${active ? 'text-white' : 'border border-[rgba(55,53,47,0.09)] bg-white hover:bg-[rgba(55,53,47,0.03)]'}`}
      style={active ? { backgroundColor: PAY_ACCENT } : undefined}
    >
      <div className={`text-[10px] font-semibold uppercase tracking-wide ${active ? 'text-white/80' : 'text-[#9b9a97]'}`}>{label}</div>
      <div className={`mt-0.5 text-[17px] font-bold tabular-nums ${active ? '' : 'text-[#37352f]'}`}>{balance ? formatCurrency(fuelBalanceNet(balance).net) : '—'}</div>
      <div className={`truncate text-[11px] tabular-nums ${active ? 'text-white/80' : 'text-[#787774]'}`}>{balance ? boughtText(balance) : '…'}</div>
    </button>
  )
}

/** Lo gastado en gasolina en el periodo elegido y cuánto de lo ganado se llevó */
function Balance({ totals }: { readonly totals: FuelBalance }) {
  const { fuelBack, net, share } = fuelBalanceNet(totals)
  return (
    <div className="space-y-2">
      <div className="rounded-xl bg-[rgba(55,53,47,0.04)] px-2 py-2.5 text-center">
        <div className="text-[10px] font-semibold uppercase tracking-wide text-[#9b9a97]">{fuelBack > 0 ? 'Gasto real' : 'Gasolina'}</div>
        <div className="mt-0.5 truncate text-[18px] font-bold tabular-nums text-[#37352f]">{formatCurrency(net)}</div>
        <div className="truncate text-[11px] tabular-nums text-[#787774]">
          {fuelBack > 0
            ? `${formatCurrency(totals.total)} − ${formatCurrency(fuelBack)}`
            : totals.gallons > 0 ? gallonsLabel(totals.gallons) : `${totals.count} ${totals.count === 1 ? 'ticket' : 'tickets'}`}
        </div>
      </div>
      {share !== null && (
        <div>
          <div className="h-1.5 overflow-hidden rounded-full bg-[rgba(55,53,47,0.08)]">
            <div className="h-full rounded-full transition-[width] duration-500" style={{ width: `${Math.min(100, share)}%`, backgroundColor: share > 30 ? '#dc2626' : PAY_ACCENT }} />
          </div>
          <p className="mt-1 text-[12px] text-[#787774]">La gasolina se llevó el <b className="text-[#37352f]">{share}%</b> de lo que ganaste.</p>
        </div>
      )}
      {fuelBack > 0 && (
        <p className="text-[12px] text-[#787774]">
          Las compañías te pagaron <b className="text-emerald-700">{formatCurrency(totals.fuelBack)}</b> para gasolina (Fuel Surcharge y TMP Fuel){totals.fuelBack > fuelBack ? `; ${formatCurrency(fuelBack)} cubren lo que gastaste y el resto cuenta como ganancia` : ': se resta de lo que gastaste'}.
        </p>
      )}
      {share === null && totals.total > 0 && <p className="text-[12px] text-[#787774]">No hay trabajos anotados en estas fechas para comparar.</p>}
    </div>
  )
}

function groupByDay(items: readonly FuelExpense[]): { date: string; total: number; items: FuelExpense[] }[] {
  const days = new Map<string, FuelExpense[]>()
  for (const item of items) days.set(item.date, [...(days.get(item.date) ?? []), item])
  return [...days.entries()].map(([date, list]) => ({ date, items: list, total: Math.round(list.reduce((sum, i) => sum + i.total, 0) * 100) / 100 }))
}

export function FuelPanel() {
  const today = getFloridaDateString()
  const [period, setPeriod] = useState<FuelPeriod>('month')
  /** Un día dentro del periodo que se ve (null: el periodo de hoy) */
  const [day, setDay] = useState<string | null>(null)
  const [refresh, setRefresh] = useState(0)
  const [sheet, setSheet] = useState<FuelSheetMode | null>(null)
  const [toast, setToast] = useState<string | null>(null)
  const anchor = day ?? today
  // Lo ganado con que se compara sigue la vista "Con / Sin propina cash"
  const withTips = useTipsView() === 'with'
  const { data, loading } = useFetchData<FuelData>(`/api/fuel?r=${refresh}&period=${period}&date=${anchor}&${tipsParam(withTips)}`)
  const range = fuelRange(period, anchor)
  const isCurrent = range.start <= today && today <= range.end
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

      {/* Trip del tablero de la jornada (opcional): reparte mejor la gasolina del día */}
      <DayMeterCard today={today} onChanged={message => { setRefresh(r => r + 1); setToast(message) }} />

      <section className="rounded-2xl border border-[rgba(55,53,47,0.09)] bg-white">
        <div className="space-y-3 border-b border-[rgba(55,53,47,0.09)] p-3">
          <PeriodPicker label="Ver el gasto por" period={period} anchor={anchor} today={today} onPeriodChange={setPeriod} onDayChange={setDay} />
          {data ? <Balance totals={data.totals} /> : <div className="h-20 animate-pulse rounded-xl bg-[rgba(55,53,47,0.05)]" />}
        </div>

        {loading && !data ? (
          <div className="space-y-2 p-3">{[0, 1, 2].map(i => <div key={i} className="h-12 animate-pulse rounded-lg bg-[rgba(55,53,47,0.05)]" />)}</div>
        ) : days.length === 0 ? (
          <div className="flex flex-col items-center gap-2 px-4 py-10 text-center">
            <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-[rgba(55,53,47,0.06)] text-[#787774]"><Fuel className="h-5 w-5" /></span>
            <p className="text-[13px] text-[#787774]">{isCurrent && period === 'month' ? 'Escanea tu primer ticket y verás aquí lo que gastas.' : 'No hay tickets en estas fechas.'}</p>
          </div>
        ) : (
          <div className="divide-y divide-[rgba(55,53,47,0.08)]">
            {days.map(group => (
              <div key={group.date}>
                <div className="flex items-center justify-between bg-[rgba(55,53,47,0.02)] px-4 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-[#9b9a97]">
                  <span>{relativeDayLabel(group.date, today, formatKeyShort(group.date))}</span>
                  <span className="tabular-nums">{formatCurrency(group.total)}</span>
                </div>
                {group.items.map(item => (
                  <button key={item.id} type="button" onClick={() => setSheet({ kind: 'edit', expense: item })} className="flex w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-[rgba(55,53,47,0.03)] touch-manipulation">
                    <span className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-lg bg-[rgba(46,117,204,0.08)]" style={{ color: PAY_ACCENT }}>
                      <Fuel className="h-4 w-4" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[14px] font-semibold text-[#37352f]">{item.station || 'Gasolina'}</span>
                      <span className="block truncate text-[12px] tabular-nums text-[#787774]">
                        {[item.fullTank ? 'Lleno' : `A medias${item.tankLevel !== null ? `, aguja en ${tankLevelLabel(item.tankLevel)}` : ''}`, item.time ? formatTimeValue(item.time) : null, item.gallons !== null ? gallonsLabel(item.gallons) : null, item.pricePerGallon !== null ? pricePerGallonLabel(item.pricePerGallon) : null].filter(Boolean).join(' · ')}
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

      <FuelTanks period={period} date={anchor} refresh={refresh} />

      {sheet && <FuelSheet key={sheet.kind === 'edit' ? sheet.expense.id : sheet.kind} mode={sheet} onClose={() => setSheet(null)} onSaved={saved} />}
    </div>
  )
}
