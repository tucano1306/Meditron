'use client'

import { useState, type ReactNode } from 'react'
import { formatDuration, formatCurrency, getMonthName, formatDateInFlorida } from '@/lib/utils'
import { describeVehicleRates, overtimeRulesOf, ruleFor, type Company } from '@/lib/companies'
import { formatKeyShort } from '@/lib/report-format'
import { formatHM } from '@/lib/display'
import { isSingleWeek } from '@/lib/date-keys'
import { capitalize, payFrequencyOf, periodWords } from '@/lib/pay-schedule'
import { Calendar, ChevronRight, Clock, DollarSign, TrendingUp, Pencil, Check, X, Flame } from 'lucide-react'
import { useTipsSwitch } from './TipsToggle'

interface DaySummary {
  date: string
  totalSeconds: number
  earnings: number
  /** Propinas en cash (aparte de lo que paga la compañía) */
  tips?: number
}

/** Semana de pago actual de la compañía */
interface PayWeekSummary {
  start: string
  end: string
  /** Número de semana ISO (solo para semanas de lunes a domingo) */
  weekNumber: number | null
  totalSeconds: number
  overtimeSeconds: number
  earnings: number
  tips?: number
}

interface MonthSummaryData {
  year: number
  month: number
  totalSeconds: number
  earnings: number
  tips?: number
}

/** Lo ganado de un periodo con o sin las propinas, y la otra cifra para comparar */
/** Las horas grandes de la semana: "38h 30m", con la h y la m más pequeñas (en decimal, 38.50 se lee como 38:50) */
function BigHours({ seconds, unitClass }: { readonly seconds: number; readonly unitClass: string }) {
  const minutes = Math.floor(Math.max(0, seconds) / 60)
  return <>{Math.floor(minutes / 60)}<span className={unitClass}>h</span> {String(minutes % 60).padStart(2, '0')}<span className={unitClass}>m</span></>
}

function EarningsWithTips({ earnings, tips = 0, withTips, light = false }: {
  readonly earnings: number
  readonly tips?: number
  readonly withTips: boolean
  /** Sobre el degradado */
  readonly light?: boolean
}) {
  return (
    <>
      <div className={`mt-1 font-bold tabular-nums ${light ? 'text-[20px] text-white' : 'text-[15px] text-emerald-600'}`}>
        {formatCurrency(withTips ? earnings + tips : earnings)}
      </div>
      {tips > 0 && (
        <div className={`mt-0.5 truncate text-[11px] tabular-nums ${light ? 'text-white/75' : 'text-ink-2'}`}>
          {withTips ? `incl. ${formatCurrency(tips)} propinas` : `Con propinas ${formatCurrency(earnings + tips)}`}
        </div>
      )}
    </>
  )
}

interface SummaryCardsProps {
  readonly company: Company
  readonly today: DaySummary
  readonly currentWeek: PayWeekSummary
  readonly monthSummary: MonthSummaryData
  /** Hay un turno de esta compañía en curso: sus horas se suman al detenerlo */
  readonly runningHere?: boolean
  /** Guarda la tarifa de la compañía; devuelve un error o null */
  readonly onSaveRate: (rate: number) => Promise<string | null>
  /** Abre los trabajos del periodo de pago actual (tocando su tarjeta) */
  readonly onOpenPeriod?: () => void
}

const cardClass = 'rounded-2xl border border-ink/[0.06] bg-white p-4 shadow-sm transition-[transform,box-shadow] duration-200 hover:-translate-y-0.5 hover:shadow-md touch-manipulation select-none'
const valueClass = 'text-[24px] font-extrabold leading-tight tracking-tight tabular-nums text-ink'

function CardTitle({ icon, tint, label, note }: { readonly icon: ReactNode; readonly tint: string; readonly label: string; readonly note?: string }) {
  return (
    <div className="mb-2 min-w-0">
      <span className={`flex h-9 w-9 items-center justify-center rounded-full ${tint}`}>{icon}</span>
      <div className="mt-2 truncate text-[12px] font-bold uppercase tracking-wide text-ink">{label}</div>
      {note && <div className="truncate text-[10px] leading-tight text-ink-3">{note}</div>}
    </div>
  )
}

function formatRate(n: number): string {
  return `$${Number.isInteger(n) ? n : n.toFixed(2)}`
}

/** Avance hacia el overtime semanal, sobre el degradado de la semana */
function WeekOvertime({ week, thresholdHours }: { readonly week: PayWeekSummary; readonly thresholdHours: number }) {
  const threshold = thresholdHours * 3600
  const inOvertime = week.overtimeSeconds > 0
  return (
    <div className="mt-4">
      <div className="h-2 overflow-hidden rounded-full bg-white/20">
        <div
          className={`h-full rounded-full transition-[width] duration-700 ${inOvertime ? 'bg-amber-300' : 'bg-white'}`}
          style={{ width: `${Math.min(100, (week.totalSeconds / threshold) * 100)}%` }}
        />
      </div>
      <div className={`mt-1.5 flex items-center gap-1 text-[11px] ${inOvertime ? 'font-semibold text-amber-200' : 'text-white/75'}`}>
        {inOvertime && <Flame className="h-3 w-3" />}
        {inOvertime ? `${formatHM(week.overtimeSeconds)} de overtime` : `Faltan ${formatHM(threshold - week.totalSeconds)} para OT`}
      </div>
    </div>
  )
}

export function SummaryCards({ company, today, currentWeek, monthSummary, runningHere = false, onSaveRate, onOpenPeriod }: Readonly<SummaryCardsProps>) {
  const rule = ruleFor(company, today.date)
  const rateOvertime = overtimeRulesOf(rule)
  // La hora de cada vehículo que no es la general: "Sprinter $25/h"
  const vehicleRates = company.trackVehicle ? describeVehicleRates(rule) : ''
  // El overtime de la semana sigue la regla vigente al empezar la semana de pago;
  // en periodos más largos (quincena, mes) la barra no aplica: el cronómetro
  // muestra el avance de la semana de trabajo
  const weekRule = ruleFor(company, currentWeek.start)
  const weeklyOvertime = weekRule.payType === 'weekly_overtime' && isSingleWeek(currentWeek) ? overtimeRulesOf(weekRule) : null
  const words = periodWords(payFrequencyOf(company, currentWeek.start))
  const periodLabel = capitalize(words.noun)

  // Con o sin propinas lo elige el interruptor de cada turno
  const { withTips } = useTipsSwitch()

  const [isEditingRate, setIsEditingRate] = useState(false)
  const [tempRate, setTempRate] = useState(String(rule.hourlyRate))
  const [isSaving, setIsSaving] = useState(false)
  const [rateError, setRateError] = useState<string | null>(null)

  const handleSaveRate = async () => {
    const newRate = Number.parseFloat(tempRate)
    if (Number.isNaN(newRate) || newRate <= 0) {
      setRateError('Tarifa inválida')
      return
    }
    setIsSaving(true)
    const saveError = await onSaveRate(newRate)
    setIsSaving(false)
    setRateError(saveError)
    if (!saveError) setIsEditingRate(false)
  }

  const periodContent = (
    <>
      <div className="flex items-center gap-2 text-[12px] font-semibold uppercase tracking-wider text-white/80">
        <span className="flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-full bg-white/20"><Calendar className="h-3.5 w-3.5" /></span>
        <span className="truncate">{periodLabel}</span>
        {currentWeek.weekNumber !== null && (
          <span className="rounded-md bg-white/20 px-1.5 py-0.5 font-mono text-[11px] font-bold text-white">{currentWeek.weekNumber}</span>
        )}
        <span className="ml-auto flex-shrink-0 text-[11px] font-medium normal-case tracking-normal text-white/70">
          {formatKeyShort(currentWeek.start)} → {formatKeyShort(currentWeek.end)}
        </span>
        {onOpenPeriod && <ChevronRight className="h-4 w-4 flex-shrink-0 text-white/70 transition-transform group-hover:translate-x-0.5" />}
      </div>
      <div className="mt-3 flex items-end justify-between gap-3">
        <div className="text-[40px] font-extrabold leading-none tracking-tight tabular-nums sm:text-[46px]">
          <BigHours seconds={currentWeek.totalSeconds} unitClass="ml-0.5 text-[24px] font-bold text-white/80" />
        </div>
        <div className="min-w-0 text-right">
          <EarningsWithTips earnings={currentWeek.earnings} tips={currentWeek.tips} withTips={withTips} light />
        </div>
      </div>
      {weeklyOvertime && <WeekOvertime week={currentWeek} thresholdHours={weeklyOvertime.thresholdHours} />}
    </>
  )

  return (
    <div className="space-y-3">
      {/* Periodo de pago actual (semana, quincena o mes) sobre el degradado; al tocarlo, sus trabajos */}
      <section className="relative overflow-hidden rounded-3xl bg-hero text-white shadow-hero">
        {onOpenPeriod ? (
          <button
            type="button"
            onClick={onOpenPeriod}
            aria-label={`Ver los trabajos de ${words.current}`}
            className="group block w-full p-5 text-left transition-transform active:scale-[0.99] touch-manipulation"
          >
            {periodContent}
          </button>
        ) : (
          <div className="p-5">{periodContent}</div>
        )}
      </section>

      <div className="grid grid-cols-2 gap-3">
        {/* Hoy */}
        <div className={cardClass}>
          <CardTitle
            icon={<Clock className="h-4 w-4 text-sky-600" />}
            tint="bg-sky-100"
            label="Hoy"
            note={formatDateInFlorida(today.date, { weekday: 'long', day: 'numeric', month: 'short' })}
          />
          <div className={valueClass}>{formatDuration(today.totalSeconds)}</div>
          <EarningsWithTips earnings={today.earnings} tips={today.tips} withTips={withTips} />
          {runningHere && (
            <div className="mt-1.5 flex items-center gap-1.5 text-[11px] font-medium text-emerald-700">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse" />
              + turno en curso
            </div>
          )}
        </div>

        {/* Mes calendario */}
        <div className={cardClass}>
          <CardTitle icon={<TrendingUp className="h-4 w-4 text-violet-600" />} tint="bg-violet-100" label={getMonthName(monthSummary.month)} note="Total del mes" />
          <div className={valueClass}>{formatHM(monthSummary.totalSeconds)}</div>
          <EarningsWithTips earnings={monthSummary.earnings} tips={monthSummary.tips} withTips={withTips} />
        </div>
      </div>

      {/* Tarifa (editable: crea una versión nueva desde esta semana) */}
      <div className="rounded-2xl border border-ink/[0.06] bg-white p-4 shadow-sm">
        <div className="flex items-center gap-3">
          <span className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-full bg-amber-100">
            <DollarSign className="h-4 w-4 text-amber-600" />
          </span>
          <div className="min-w-0 flex-1">
            <div className="text-[12px] font-bold uppercase tracking-wide text-ink">Tarifa</div>
            {!isEditingRate && (
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span className="text-[20px] font-extrabold leading-tight tracking-tight tabular-nums text-ink">
                  {formatRate(rule.hourlyRate)}<span className="ml-1 text-[12px] font-medium text-ink-2">USD/hr</span>
                </span>
                {rateOvertime && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
                    <Flame className="h-2.5 w-2.5" />
                    OT {rateOvertime.multiplier}x · {rateOvertime.thresholdHours}h/{rule.payType === 'daily_overtime' ? 'día' : 'sem'}
                  </span>
                )}
              </div>
            )}
            {!isEditingRate && vehicleRates && <div className="text-[12px] text-ink-2">{vehicleRates}</div>}
          </div>
          {!isEditingRate && (
            <button
              type="button"
              onClick={() => {
                setTempRate(String(rule.hourlyRate))
                setRateError(null)
                setIsEditingRate(true)
              }}
              aria-label="Editar tarifa"
              className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-full bg-ink/[0.05] text-ink-2 transition-colors hover:bg-ink/[0.1] hover:text-ink touch-manipulation"
            >
              <Pencil className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
        {isEditingRate && (
          <div className="mt-3 space-y-2">
            <div className="flex items-center gap-2">
              <div className="flex flex-1 items-center gap-1 rounded-xl border border-ink/[0.12] bg-white px-3 focus-within:border-brand focus-within:ring-2 focus-within:ring-brand/20">
                <span className="text-[15px] text-ink-2">$</span>
                <input
                  type="number"
                  value={tempRate}
                  onChange={(e) => setTempRate(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') handleSaveRate() }}
                  aria-label="Tarifa por hora"
                  className="w-full bg-transparent py-2 font-semibold text-ink focus:outline-none"
                  style={{ fontSize: '16px' }}
                  step="0.01"
                  min="0"
                  autoFocus
                />
              </div>
              <button
                type="button"
                onClick={handleSaveRate}
                disabled={isSaving}
                aria-label="Guardar tarifa"
                className="flex h-10 w-10 items-center justify-center rounded-full bg-brand-gradient text-white shadow-hero transition-opacity disabled:opacity-60 touch-manipulation"
              >
                <Check className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => setIsEditingRate(false)}
                aria-label="Cancelar"
                className="flex h-10 w-10 items-center justify-center rounded-full bg-ink/[0.05] text-ink-2 transition-colors hover:bg-ink/[0.1] hover:text-ink touch-manipulation"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="text-[11px] leading-snug text-ink-3">{words.noun === 'semana' ? 'Aplica desde esta semana; las anteriores no cambian.' : `Aplica desde ${words.current}; lo anterior no cambia.`}</p>
            {rateError && <p className="text-[11px] text-red-600">{rateError}</p>}
          </div>
        )}
      </div>
    </div>
  )
}
