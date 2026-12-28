'use client'

import { useState, type ReactNode } from 'react'
import { Banknote, ChevronLeft, ChevronRight, Receipt, Route, SquareParking, TrendingDown, TrendingUp, Wallet } from 'lucide-react'
import { formatRange, withAlpha } from '@/lib/display'
import { fuelRange } from '@/lib/fuel'
import { addDaysToKey } from '@/lib/date-keys'
import { formatCurrency, getFloridaDateString } from '@/lib/utils'
import { JOB_EXTRAS, type JobExtraKey } from '@/lib/payment-jobs'
import { compareWeeks, PERSONAL_CATEGORIES } from '@/lib/personal-expenses'
import { lineResult, weekNet, type ParkingDeal, type WeekReport } from '@/lib/week-report'
import { Segmented } from '../fare/shared'
import { scopeParam, useFetchData } from './data'
import { jobsLabel } from './PeriodTile'
import { PERSONAL_LOOK } from './personal-look'

// Cuentas de la semana (lunes a domingo) en el Resumen de Por Pago: lo ganado
// (lo mismo que en Trabajos), los gastos del viaje con lo que te pagan de ellos
// (y el parking fijo) y lo que te queda: si la compañía te paga todo, lo mismo
// que ganaste. Con varias compañías empieza en la elegida, solo con lo suyo; en
// "Todas" se suman y se restan los gastos personales, que no son de ninguna.
// Abre en la semana que corre o, mientras no tenga trabajos cerrados (un lunes
// temprano), en la última que tuvo. Debajo, los gastos personales comparados con
// la semana anterior.

const ICONS: Record<JobExtraKey, ReactNode> = {
  tolls: <Route className="h-4 w-4" />,
  parking: <SquareParking className="h-4 w-4" />,
  misc: <Receipt className="h-4 w-4" />,
}

/** +$2.00 / −$4.00 / $0.00 */
function signed(value: number): string {
  if (Math.abs(value) < 0.005) return formatCurrency(0)
  return `${value > 0 ? '+' : '−'}${formatCurrency(Math.abs(value))}`
}

function toneOf(value: number): string {
  if (value > 0.004) return 'text-emerald-600'
  if (value < -0.004) return 'text-[#dc2626]'
  return 'text-ink-2'
}

function Row({ icon, label, detail, value, tone = 'text-ink', children }: {
  readonly icon: ReactNode
  readonly label: string
  readonly detail?: ReactNode
  readonly value: string
  readonly tone?: string
  readonly children?: ReactNode
}) {
  return (
    <div className="py-2.5">
      <div className="flex items-center gap-3">
        <span className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-lg bg-ink/[0.06] text-ink-2">{icon}</span>
        <span className="min-w-0 flex-1">
          <span className="block text-[14px] font-semibold text-ink">{label}</span>
          {detail && <span className="block text-[12px] tabular-nums text-ink-2">{detail}</span>}
        </span>
        <span className={`flex-shrink-0 text-[15px] font-bold tabular-nums ${tone}`}>{value}</span>
      </div>
      {children}
    </div>
  )
}

/**
 * "Larry's paga $10 por trabajo, o lo que pagaste si fue más: te paga $24 por 2
 * trabajos. Gastaste $18 → te sobran $6 (aparte de lo ganado)"
 */
function ParkingMath({ deal }: { readonly deal: ParkingDeal }) {
  return (
    <div className="ml-11 mt-1.5 rounded-lg px-2.5 py-1.5 text-[12px] leading-relaxed text-ink-2" style={{ backgroundColor: withAlpha(deal.color, 0.07) }}>
      <span className="font-semibold text-ink">{deal.name}</span> paga {formatCurrency(deal.allowance)} por trabajo, o lo que pagaste si fue más:
      te paga <span className="tabular-nums">{formatCurrency(deal.paid)}</span> por {jobsLabel(deal.jobs)}. Gastaste{' '}
      <span className="tabular-nums">{formatCurrency(deal.spent)}</span> →{' '}
      {deal.extra > 0.004
        ? <b className="text-emerald-600">te sobran {formatCurrency(deal.extra)} (aparte de lo ganado)</b>
        : <b className="text-ink-2">quedas parejo</b>}
    </div>
  )
}

/** Los gastos personales de la semana contra los de la anterior */
function PersonalVsLast({ report }: { readonly report: WeekReport }) {
  const { personal, previousPersonal } = report
  if (personal.count === 0 && previousPersonal.count === 0) return null
  if (previousPersonal.count === 0) {
    return <p className="text-[12px] text-ink-2">La semana anterior no anotaste gastos personales.</p>
  }
  const comparison = compareWeeks(personal.total, previousPersonal.total)
  const verb = report.start <= report.today && report.today <= report.end ? 'vas' : 'fueron'
  const less = comparison.tone !== 'more'
  return (
    <div className={`flex items-center gap-2 rounded-xl px-3 py-2 text-[12px] ${less ? 'bg-emerald-50 text-emerald-800' : 'bg-orange-50 text-orange-800'}`}>
      {less ? <TrendingDown className="h-4 w-4 flex-shrink-0" /> : <TrendingUp className="h-4 w-4 flex-shrink-0" />}
      <span className="min-w-0">
        Gastos personales: {verb} <b className="tabular-nums">{formatCurrency(personal.total)}</b> contra{' '}
        <b className="tabular-nums">{formatCurrency(previousPersonal.total)}</b> la semana anterior
        {comparison.tone === 'same' ? ' · igual' : ` · ${formatCurrency(comparison.diff)} ${comparison.tone === 'less' ? 'menos' : 'más'}`}
      </span>
    </div>
  )
}

type View = 'company' | 'all'

interface WeekReportCardProps {
  /** Compañía que se ve (NO_COMPANY = sin compañía); null = todas */
  readonly scope: string | null
  /** Nombre de la compañía que se ve, si hay otras; null: las cuentas son de todo */
  readonly companyName: string | null
  readonly refreshKey: number
  /** Lo ganado con la propina cash (interruptor del Resumen) */
  readonly withTips: boolean
  /** Lunes de la semana con que abre: la que corre o, si aún no tiene trabajos cerrados, la última que tuvo */
  readonly openWeek: string
}

export function WeekReportCard({ scope, companyName, refreshKey, withTips, openWeek }: WeekReportCardProps) {
  const today = getFloridaDateString()
  const thisWeek = fuelRange('week', today).start
  /** Lunes de la semana elegida con las flechas; sin elegir, la de openWeek */
  const [picked, setPicked] = useState<string | null>(null)
  const start = picked ?? openWeek
  const [view, setView] = useState<View>(companyName ? 'company' : 'all')
  // Solo lo de la compañía elegida: sin lo personal, que no es de ninguna
  const only = view === 'company' ? companyName : null
  const { data: report } = useFetchData<WeekReport>(`/api/payment/week-report?date=${start}&r=${refreshKey}${only ? scopeParam(scope) : ''}`, view)
  const shown = report && report.start === start ? report : null
  const net = shown ? weekNet(shown, withTips) : null
  const tripLines = shown ? JOB_EXTRAS.filter(({ key }) => shown.lines[key].spent > 0 || shown.lines[key].back > 0) : []
  const personalParts = shown ? PERSONAL_CATEGORIES.filter(({ value }) => shown.personal[value] > 0) : []

  return (
    <section className="rounded-xl border border-ink/[0.09] bg-white p-4 shadow-sm">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="text-[14px] font-semibold text-ink">Cuentas de la semana</div>
          <div className="text-[11px] text-ink-2">Lunes a domingo · {only ? `solo ${only}` : 'todas tus compañías'}</div>
        </div>
        <div className="flex flex-shrink-0 items-center gap-1">
          <button type="button" onClick={() => setPicked(addDaysToKey(start, -7))} aria-label="Semana anterior" className="rounded-lg p-1.5 text-ink-2 hover:bg-ink/[0.06] touch-manipulation">
            <ChevronLeft className="h-4 w-4" />
          </button>
          <span className="min-w-[92px] text-center text-[12px] font-semibold tabular-nums text-ink">
            {start === thisWeek ? 'Esta semana' : formatRange(start, addDaysToKey(start, 6))}
          </span>
          <button
            type="button"
            onClick={() => setPicked(addDaysToKey(start, 7))}
            disabled={start >= thisWeek}
            aria-label="Semana siguiente"
            className="rounded-lg p-1.5 text-ink-2 hover:bg-ink/[0.06] disabled:opacity-30 touch-manipulation"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>
      </div>

      {companyName && (
        <div className="mt-3">
          <Segmented<View>
            label="De qué compañía son las cuentas"
            value={view}
            options={[{ value: 'company', label: companyName }, { value: 'all', label: 'Todas' }]}
            onChange={setView}
          />
        </div>
      )}

      {!shown || !net ? (
        <div className="mt-4 space-y-2">{[0, 1, 2].map(i => <div key={i} className="h-12 animate-pulse rounded-lg bg-ink/[0.05]" />)}</div>
      ) : (
        <div className="animate-fade-in">
          <div className="card-night mt-3 rounded-2xl px-4 py-3">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-white/75">Te queda</div>
            <div className="text-[30px] font-extrabold leading-tight tabular-nums">{net.kept < 0 ? '−' : ''}{formatCurrency(Math.abs(net.kept))}</div>
            <div className="text-[11px] text-white/75">{only ? 'Lo ganado menos lo que gastaste y no te pagan, sin contar la gasolina' : 'Lo ganado menos tus gastos, sin contar la gasolina'}</div>
          </div>

          <div className="mt-2 divide-y divide-ink/[0.08]">
            <Row
              icon={<Banknote className="h-4 w-4" />}
              label="Ganado"
              detail={`${jobsLabel(shown.jobs)} · ${withTips ? 'con propina cash' : 'sin propinas'}`}
              value={formatCurrency(net.earned)}
              tone="text-emerald-600"
            />

            {tripLines.length === 0 ? (
              <Row icon={<Receipt className="h-4 w-4" />} label="Gastos del viaje" detail="Sin tolls, parking ni misceláneos" value={formatCurrency(0)} tone="text-ink-2" />
            ) : tripLines.map(({ key, label }) => {
              const line = shown.lines[key]
              const result = lineResult(line)
              // Lo de más que no es del parking fijo (ese se explica debajo): un gasto que no anotaste
              const fixed = key === 'parking' ? shown.parking.reduce((sum, deal) => sum + deal.extra, 0) : 0
              const unnoted = Math.round((line.extra - fixed) * 100) / 100
              return (
                <Row
                  key={key}
                  icon={ICONS[key]}
                  label={label}
                  detail={`Gastaste ${formatCurrency(line.spent)}${key === 'misc' && shown.miscOutside > 0 ? ` (${formatCurrency(shown.miscOutside)} aparte)` : ''} · te pagan ${formatCurrency(line.back)}${unnoted > 0.004 ? ` · ${formatCurrency(unnoted)} más de lo que anotaste` : ''}`}
                  value={signed(result)}
                  tone={toneOf(result)}
                >
                  {key === 'parking' && shown.parking.map(deal => <ParkingMath key={deal.companyId} deal={deal} />)}
                </Row>
              )
            })}

            {!only && (
              <Row
                icon={<Wallet className="h-4 w-4" />}
                label="Gastos personales"
                detail={personalParts.length > 0
                  ? personalParts.map(({ value, label }) => (
                      <span key={value} className="mr-2 inline-flex items-center gap-1">
                        <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: PERSONAL_LOOK[value].color }} />
                        {label} {formatCurrency(shown.personal[value])}
                      </span>
                    ))
                  : 'No anotaste ninguno'}
                value={signed(-shown.personal.total)}
                tone={shown.personal.total > 0 ? 'text-[#dc2626]' : 'text-ink-2'}
              />
            )}
          </div>

          {only ? (
            <p className="mt-1 text-[12px] text-ink-3">Tus gastos personales y los misceláneos aparte se restan en «Todas».</p>
          ) : (
            <div className="mt-2">
              <PersonalVsLast report={shown} />
            </div>
          )}
        </div>
      )}
    </section>
  )
}
