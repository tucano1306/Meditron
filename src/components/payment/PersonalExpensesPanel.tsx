'use client'

import { useState } from 'react'
import { Plus, Wallet } from 'lucide-react'
import { fuelRange, type FuelPeriod } from '@/lib/fuel'
import { PERSONAL_CATEGORIES, personalCategoryLabel, type PersonalExpense, type PersonalSummary, type PersonalTotals } from '@/lib/personal-expenses'
import { formatKeyShort } from '@/lib/report-format'
import { formatCurrency, getFloridaDateString } from '@/lib/utils'
import { PeriodPicker } from '../PeriodPicker'
import { useFetchData } from './data'
import { PeriodTile } from './PeriodTile'
import { PersonalExpenseSheet } from './PersonalExpenseSheet'
import { PERSONAL_LOOK } from './personal-look'
import { relativeDayLabel } from './shared'

// Gastos personales: lo que el chofer gasta fuera de los trabajos (comida,
// compras…) por día, semana (lunes a domingo) o mes. Tocar uno lo corrige.
// En el Resumen se restan de lo ganado en la semana.

interface PersonalData {
  summary: PersonalSummary
  period: FuelPeriod
  start: string
  end: string
  today: string
  expenses: PersonalExpense[]
  totals: PersonalTotals
}

const countLabel = (count: number) => (count === 1 ? '1 gasto' : `${count} gastos`)

function Tile({ label, totals, active, onClick }: {
  readonly label: string
  readonly totals: PersonalTotals | undefined
  readonly active: boolean
  readonly onClick: () => void
}) {
  return (
    <PeriodTile
      label={label}
      value={totals ? formatCurrency(totals.total) : '—'}
      detail={totals ? (totals.count > 0 ? countLabel(totals.count) : 'Nada') : '…'}
      active={active}
      onClick={onClick}
    />
  )
}

/** Comida, compras y otros del periodo, y el total */
function Breakdown({ totals }: { readonly totals: PersonalTotals }) {
  return (
    <div className="space-y-2">
      <div className="grid grid-cols-3 gap-1 rounded-xl bg-ink/[0.04] p-1 text-center">
        {PERSONAL_CATEGORIES.map(({ value, label }) => (
          <div key={value} className="min-w-0 rounded-lg px-1 py-1.5">
            <span className="flex items-center justify-center gap-1 text-[10px] font-semibold uppercase tracking-wide text-ink-3">
              <span style={{ color: PERSONAL_LOOK[value].color }}>{PERSONAL_LOOK[value].icon}</span>
              <span className="truncate">{label}</span>
            </span>
            <span className={`mt-0.5 block truncate text-[16px] font-bold tabular-nums ${totals[value] > 0 ? 'text-ink' : 'text-ink-4'}`}>{formatCurrency(totals[value])}</span>
          </div>
        ))}
      </div>
      <div className="flex items-baseline justify-between gap-2 px-1">
        <span className="text-[13px] text-ink-2">Total{totals.count > 0 ? ` · ${countLabel(totals.count)}` : ''}</span>
        <span className="text-[18px] font-bold tabular-nums text-ink">{formatCurrency(totals.total)}</span>
      </div>
    </div>
  )
}

function groupByDay(expenses: readonly PersonalExpense[]): { date: string; total: number; expenses: PersonalExpense[] }[] {
  const days = new Map<string, PersonalExpense[]>()
  for (const expense of expenses) days.set(expense.date, [...(days.get(expense.date) ?? []), expense])
  return [...days.entries()].map(([date, list]) => ({
    date,
    expenses: list,
    total: Math.round(list.reduce((sum, e) => sum + e.amount, 0) * 100) / 100,
  }))
}

function ExpenseRow({ expense, onOpen }: { readonly expense: PersonalExpense; readonly onOpen: (expense: PersonalExpense) => void }) {
  const look = PERSONAL_LOOK[expense.category]
  const label = personalCategoryLabel(expense.category)
  return (
    <button type="button" onClick={() => onOpen(expense)} className="flex w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-ink/[0.03] touch-manipulation">
      <span className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-lg text-white" style={{ backgroundColor: look.color }} aria-hidden>
        {look.icon}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[14px] font-semibold text-ink">{expense.note || label}</span>
        {expense.note && <span className="block truncate text-[12px] text-ink-2">{label}</span>}
      </span>
      <span className="flex-shrink-0 text-[15px] font-bold tabular-nums text-ink">{formatCurrency(expense.amount)}</span>
    </button>
  )
}

interface PersonalExpensesPanelProps {
  /** Cambia cuando se guarda algo en Por Pago: se vuelve a pedir */
  readonly refreshKey: number
  /** Se guardó, corrigió o borró un gasto */
  readonly onChanged: (message: string) => void
}

export function PersonalExpensesPanel({ refreshKey, onChanged }: PersonalExpensesPanelProps) {
  const today = getFloridaDateString()
  const [period, setPeriod] = useState<FuelPeriod>('week')
  /** Un día dentro del periodo que se ve (null: el periodo de hoy) */
  const [day, setDay] = useState<string | null>(null)
  const anchor = day ?? today
  /** Hoja abierta: null cerrada; 'new' uno nuevo; o el gasto que se corrige */
  const [sheet, setSheet] = useState<PersonalExpense | 'new' | null>(null)
  const [savedKey, setSavedKey] = useState(0)
  const { data, loading } = useFetchData<PersonalData>(`/api/personal-expenses?r=${refreshKey}-${savedKey}&period=${period}&date=${anchor}`)
  const range = fuelRange(period, anchor)
  const isCurrent = range.start <= today && today <= range.end
  const days = data ? groupByDay(data.expenses) : []

  const show = (next: FuelPeriod) => {
    setPeriod(next)
    setDay(null)
  }

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-3 gap-2">
        <Tile label="Hoy" totals={data?.summary.today} active={period === 'day' && isCurrent} onClick={() => show('day')} />
        <Tile label="Semana" totals={data?.summary.week} active={period === 'week' && isCurrent} onClick={() => show('week')} />
        <Tile label="Mes" totals={data?.summary.month} active={period === 'month' && isCurrent} onClick={() => show('month')} />
      </div>

      <button
        type="button"
        onClick={() => setSheet('new')}
        className="group flex w-full items-center gap-3 rounded-2xl border border-ink/[0.06] bg-white px-4 py-3.5 text-left shadow-sm transition-[transform,box-shadow] duration-200 hover:-translate-y-0.5 hover:shadow-md touch-manipulation"
      >
        <span className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-2xl bg-brand-gradient text-white shadow-hero transition-transform duration-200 group-hover:scale-105">
          <Plus className="h-5 w-5" strokeWidth={2.5} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[15px] font-bold text-ink">Anotar gasto personal</span>
          <span className="block text-[12px] text-ink-2">Comida, compras… lo que gastas fuera de los trabajos</span>
        </span>
      </button>

      <section className="rounded-2xl border border-ink/[0.09] bg-white">
        <div className="space-y-3 border-b border-ink/[0.09] p-3">
          <PeriodPicker label="Ver los gastos por" period={period} anchor={anchor} today={today} onPeriodChange={setPeriod} onDayChange={setDay} />
          {data ? <Breakdown totals={data.totals} /> : <div className="h-24 animate-pulse rounded-xl bg-ink/[0.05]" />}
        </div>

        {loading && !data ? (
          <div className="space-y-2 p-3">{[0, 1, 2].map(i => <div key={i} className="h-12 animate-pulse rounded-lg bg-ink/[0.05]" />)}</div>
        ) : days.length === 0 ? (
          <div className="flex flex-col items-center gap-2 px-4 py-10 text-center">
            <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-ink/[0.06] text-ink-2"><Wallet className="h-5 w-5" /></span>
            <p className="text-[13px] text-ink-2">No anotaste gastos personales en estas fechas.</p>
            <p className="text-[12px] text-ink-3">En el Resumen se restan de lo que ganaste en la semana.</p>
          </div>
        ) : (
          <div className="divide-y divide-ink/[0.08]">
            {days.map(group => (
              <div key={group.date}>
                <div className="flex items-center justify-between bg-ink/[0.02] px-4 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-ink-3">
                  <span>{relativeDayLabel(group.date, today, formatKeyShort(group.date))}</span>
                  <span className="tabular-nums">{formatCurrency(group.total)}</span>
                </div>
                {group.expenses.map(expense => <ExpenseRow key={expense.id} expense={expense} onOpen={setSheet} />)}
              </div>
            ))}
          </div>
        )}
      </section>

      {sheet && (
        <PersonalExpenseSheet
          editing={sheet === 'new' ? null : sheet}
          onClose={() => setSheet(null)}
          onSaved={message => {
            setSheet(null)
            setSavedKey(k => k + 1)
            onChanged(message)
          }}
        />
      )}
    </div>
  )
}
