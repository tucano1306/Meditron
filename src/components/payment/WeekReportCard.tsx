'use client'

import { useState, type ReactNode } from 'react'
import { Banknote, ChevronLeft, ChevronRight, Receipt, Route, SquareParking, TrendingDown, TrendingUp, Wallet } from 'lucide-react'
import { formatRange } from '@/lib/display'
import { fuelRange } from '@/lib/fuel'
import { addDaysToKey } from '@/lib/date-keys'
import { formatCurrency, getFloridaDateString } from '@/lib/utils'
import { JOB_EXTRAS, type JobExtraKey } from '@/lib/payment-jobs'
import { compareWeeks, PERSONAL_CATEGORIES } from '@/lib/personal-expenses'
import { lineResult, weekNet, type ParkingDeal, type WeekReport } from '@/lib/week-report'
import { useFetchData } from './data'
import { jobsLabel } from './PeriodTile'
import { PERSONAL_LOOK } from './personal-look'

// Cuentas de la semana (lunes a domingo) en el Resumen de Por Pago, de todas
// las compañías: lo ganado, los gastos del viaje con lo que te pagan de ellos
// (y el parking fijo), los gastos personales y lo que te queda. Debajo, los
// gastos personales comparados con la semana anterior.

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

/** Lo que sobró (va a lo ganado) y lo que faltó del parking fijo de una compañía */
function parkingVerdict(deal: ParkingDeal): ReactNode {
  const extra = deal.extra > 0.004 ? <b className="text-emerald-600">te sobran {formatCurrency(deal.extra)} (se suman a lo ganado)</b> : null
  const short = deal.short > 0.004 ? <b className="text-[#dc2626]">te faltan {formatCurrency(deal.short)}</b> : null
  if (extra && short) return <>{extra} y {short}</>
  return extra ?? short ?? <b className="text-ink-2">quedas parejo</b>
}

/** "Larry's paga $10 por trabajo: 2 × $10 = $20. Gastaste $14 → te sobran $6 (se suman a lo ganado)" */
function ParkingMath({ deal }: { readonly deal: ParkingDeal }) {
  return (
    <div className="ml-11 mt-1.5 rounded-lg px-2.5 py-1.5 text-[12px] leading-relaxed text-ink-2" style={{ backgroundColor: `${deal.color}12` }}>
      <span className="font-semibold text-ink">{deal.name}</span> paga {formatCurrency(deal.allowance)} por trabajo:{' '}
      <span className="tabular-nums">{deal.jobs} × {formatCurrency(deal.allowance)} = {formatCurrency(deal.paid)}</span>. Gastaste{' '}
      <span className="tabular-nums">{formatCurrency(deal.spent)}</span> → {parkingVerdict(deal)}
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

interface WeekReportCardProps {
  readonly refreshKey: number
  /** Lo ganado con la propina cash (interruptor del Resumen) */
  readonly withTips: boolean
}

export function WeekReportCard({ refreshKey, withTips }: WeekReportCardProps) {
  const today = getFloridaDateString()
  const thisWeek = fuelRange('week', today).start
  /** Lunes de la semana que se ve */
  const [start, setStart] = useState(thisWeek)
  const { data: report } = useFetchData<WeekReport>(`/api/payment/week-report?date=${start}&r=${refreshKey}`)
  const shown = report && report.start === start ? report : null
  const net = shown ? weekNet(shown, withTips) : null
  const tripLines = shown ? JOB_EXTRAS.filter(({ key }) => shown.lines[key].spent > 0 || shown.lines[key].back > 0) : []
  const personalParts = shown ? PERSONAL_CATEGORIES.filter(({ value }) => shown.personal[value] > 0) : []

  return (
    <section className="rounded-xl border border-ink/[0.09] bg-white p-4 shadow-sm">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="text-[14px] font-semibold text-ink">Cuentas de la semana</div>
          <div className="text-[11px] text-ink-2">Lunes a domingo · todas tus compañías</div>
        </div>
        <div className="flex flex-shrink-0 items-center gap-1">
          <button type="button" onClick={() => setStart(addDaysToKey(start, -7))} aria-label="Semana anterior" className="rounded-lg p-1.5 text-ink-2 hover:bg-ink/[0.06] touch-manipulation">
            <ChevronLeft className="h-4 w-4" />
          </button>
          <span className="min-w-[92px] text-center text-[12px] font-semibold tabular-nums text-ink">
            {start === thisWeek ? 'Esta semana' : formatRange(start, addDaysToKey(start, 6))}
          </span>
          <button
            type="button"
            onClick={() => setStart(addDaysToKey(start, 7))}
            disabled={start >= thisWeek}
            aria-label="Semana siguiente"
            className="rounded-lg p-1.5 text-ink-2 hover:bg-ink/[0.06] disabled:opacity-30 touch-manipulation"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>
      </div>

      {!shown || !net ? (
        <div className="mt-4 space-y-2">{[0, 1, 2].map(i => <div key={i} className="h-12 animate-pulse rounded-lg bg-ink/[0.05]" />)}</div>
      ) : (
        <div className="animate-fade-in">
          <div className="mt-3 rounded-2xl bg-hero px-4 py-3 text-white shadow-hero">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-white/75">Te queda</div>
            <div className="text-[30px] font-extrabold leading-tight tabular-nums">{net.kept < 0 ? '−' : ''}{formatCurrency(Math.abs(net.kept))}</div>
            <div className="text-[11px] text-white/75">Lo ganado menos tus gastos, sin contar la gasolina</div>
          </div>

          <div className="mt-2 divide-y divide-ink/[0.08]">
            <Row
              icon={<Banknote className="h-4 w-4" />}
              label="Ganado"
              detail={`${jobsLabel(shown.jobs)} · ${withTips ? 'con propina cash' : 'sin propinas'}`}
              value={formatCurrency(net.earned)}
              tone="text-emerald-600"
            >
              {net.extra > 0 && (
                <div className="ml-11 mt-1.5 rounded-lg bg-emerald-50 px-2.5 py-1.5 text-[12px] tabular-nums text-emerald-800">
                  Pagos {formatCurrency(net.pay)} <b>+ {formatCurrency(net.extra)}</b> que te sobró del parking fijo
                </div>
              )}
            </Row>

            {tripLines.length === 0 ? (
              <Row icon={<Receipt className="h-4 w-4" />} label="Gastos del viaje" detail="Sin tolls, parking ni misceláneos" value={formatCurrency(0)} tone="text-ink-2" />
            ) : tripLines.map(({ key, label }) => {
              const line = shown.lines[key]
              const result = lineResult(line)
              return (
                <Row
                  key={key}
                  icon={ICONS[key]}
                  label={label}
                  detail={`Gastaste ${formatCurrency(line.spent)}${key === 'misc' && shown.miscOutside > 0 ? ` (${formatCurrency(shown.miscOutside)} aparte)` : ''} · te pagan ${formatCurrency(line.back)}${line.extra > 0 ? ` · ${formatCurrency(line.extra)} a lo ganado` : ''}`}
                  value={signed(result)}
                  tone={toneOf(result)}
                >
                  {key === 'parking' && shown.parking.map(deal => <ParkingMath key={deal.companyId} deal={deal} />)}
                </Row>
              )
            })}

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
          </div>

          <div className="mt-2">
            <PersonalVsLast report={shown} />
          </div>
        </div>
      )}
    </section>
  )
}
