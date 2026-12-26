'use client'

import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { Equal, PartyPopper, TrendingUp, type LucideIcon } from 'lucide-react'
import { formatRange } from '@/lib/display'
import { fuelRange } from '@/lib/fuel'
import { addDaysToKey } from '@/lib/date-keys'
import { formatCurrency, getFloridaDateString } from '@/lib/utils'
import { compareWeeks, PERSONAL_CATEGORIES, type PersonalTotals, type WeekComparison } from '@/lib/personal-expenses'
import type { WeekReport } from '@/lib/week-report'
import { Confetti } from '../guide/Confetti'
import { GUIDE_BACKDROP, GUIDE_DIALOG, GuideCta, GuideRays, GuideSparks } from '../guide/GuideFx'

// Al abrir el Resumen, una vez por semana: cómo fueron los gastos personales
// de la semana que terminó comparados con la anterior. Felicita si gastó menos
// y avisa si gastó más.

const SEEN_KEY = 'week-verdict-seen:'

interface Look {
  readonly header: string
  readonly Icon: LucideIcon
  readonly iconColor: string
  readonly kickerColor: string
  readonly title: string
  readonly text: string
  readonly cta: string
  readonly confetti: number
}

function lookOf(comparison: WeekComparison, current: number, previous: number): Look {
  const percent = comparison.percent !== null && comparison.percent > 0 ? ` (${comparison.percent}%)` : ''
  if (comparison.tone === 'less') {
    return {
      header: 'bg-gradient-to-br from-emerald-500 via-emerald-600 to-teal-700', Icon: PartyPopper, iconColor: 'text-emerald-600', kickerColor: 'text-emerald-600',
      title: '¡Gastaste menos!',
      text: `En gastos personales se te fueron ${formatCurrency(current)}: ${formatCurrency(comparison.diff)} menos${percent} que la semana anterior. ¡Sigue así!`,
      cta: '¡Vamos!', confetti: 40,
    }
  }
  if (comparison.tone === 'more') {
    return {
      header: 'bg-gradient-to-br from-amber-500 via-orange-500 to-red-500', Icon: TrendingUp, iconColor: 'text-orange-600', kickerColor: 'text-orange-600',
      title: 'Gastaste más que la semana anterior',
      text: `En gastos personales se te fueron ${formatCurrency(current)}: ${formatCurrency(comparison.diff)} más${percent} que la semana anterior (${formatCurrency(previous)}). Esta semana puedes bajarle.`,
      cta: 'Entendido', confetti: 0,
    }
  }
  return {
    header: 'bg-gradient-to-br from-sky-500 via-sky-600 to-indigo-600', Icon: Equal, iconColor: 'text-sky-600', kickerColor: 'text-sky-600',
    title: 'Igual que la semana anterior',
    text: `En gastos personales se te fueron ${formatCurrency(current)}, lo mismo que la semana anterior.`,
    cta: 'Listo', confetti: 0,
  }
}

/** Lo que más gastó en la semana: "Comida $60.00" */
function topCategory(totals: PersonalTotals): string | null {
  const top = [...PERSONAL_CATEGORIES].sort((a, b) => totals[b.value] - totals[a.value])[0]
  return top && totals[top.value] > 0 ? `${top.label} ${formatCurrency(totals[top.value])}` : null
}

function seen(start: string): boolean {
  try {
    return localStorage.getItem(SEEN_KEY + start) === '1'
  } catch {
    return true
  }
}

function markSeen(start: string) {
  try {
    localStorage.setItem(SEEN_KEY + start, '1')
  } catch { /* sin almacenamiento */ }
}

/** La semana que terminó, si tiene gastos personales que comparar con la anterior y no se ha visto */
function useClosedWeek(): WeekReport | null {
  const [report, setReport] = useState<WeekReport | null>(null)
  useEffect(() => {
    const lastWeek = fuelRange('week', addDaysToKey(getFloridaDateString(), -7))
    if (seen(lastWeek.start)) return
    let cancelled = false
    fetch(`/api/payment/week-report?date=${lastWeek.start}`)
      .then(res => res.json())
      .then(json => {
        const data = json.success ? (json.data as WeekReport) : null
        if (!cancelled && data && data.personal.count > 0 && data.previousPersonal.count > 0) setReport(data)
      })
      .catch(() => { /* sin conexión: se intenta la próxima vez */ })
    return () => { cancelled = true }
  }, [])
  return report
}

export function WeekVerdict() {
  const report = useClosedWeek()
  const [closed, setClosed] = useState(false)

  useEffect(() => {
    if (!report || closed) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      markSeen(report.start)
      setClosed(true)
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [report, closed])

  if (!report || closed) return null

  const current = report.personal.total
  const previous = report.previousPersonal.total
  const comparison = compareWeeks(current, previous)
  const look = lookOf(comparison, current, previous)
  const top = topCategory(report.personal)
  const { Icon } = look
  const close = () => {
    markSeen(report.start)
    setClosed(true)
  }

  return createPortal(
    <dialog open aria-label={look.title} className={GUIDE_DIALOG}>
      <div className={GUIDE_BACKDROP} />
      {look.confetti > 0 && <Confetti count={look.confetti} />}

      <div className="relative w-full max-w-sm animate-guide-pop">
        <div className="max-h-[88dvh] overflow-y-auto rounded-[28px] bg-white shadow-2xl">
          <div className={`keep-light relative flex h-40 items-center justify-center overflow-hidden ${look.header}`}>
            <GuideRays />
            <GuideSparks />
            <span className="absolute left-4 top-4 rounded-full bg-white/20 px-2.5 py-1 text-[11px] font-extrabold uppercase tracking-wider text-white ring-1 ring-white/30">
              Tu semana
            </span>
            <span className="relative flex h-24 w-24 items-center justify-center rounded-full bg-white shadow-xl animate-guide-badge">
              <Icon className={`h-11 w-11 ${look.iconColor}`} strokeWidth={2} />
            </span>
          </div>

          <div className="px-6 pb-6 pt-5 text-center">
            <div className={`text-[12px] font-extrabold uppercase tracking-wider ${look.kickerColor}`}>Semana {formatRange(report.start, report.end)}</div>
            <h2 className="mt-1 text-[24px] font-extrabold leading-tight tracking-tight text-ink">{look.title}</h2>
            <p className="mt-2 text-[14px] leading-relaxed text-ink-2">{look.text}</p>

            <div className="mt-4 grid grid-cols-2 gap-2">
              <div className="rounded-2xl bg-ink/[0.04] px-3 py-2.5">
                <div className="text-[10px] font-bold uppercase tracking-wider text-ink-3">Semana anterior</div>
                <div className="mt-0.5 text-[20px] font-extrabold tabular-nums text-ink-2">{formatCurrency(previous)}</div>
              </div>
              <div className={`rounded-2xl px-3 py-2.5 ring-1 ${comparison.tone === 'more' ? 'bg-orange-50 ring-orange-100' : 'bg-emerald-50 ring-emerald-100'}`}>
                <div className={`text-[10px] font-bold uppercase tracking-wider ${comparison.tone === 'more' ? 'text-orange-700' : 'text-emerald-700'}`}>Semana que terminó</div>
                <div className="mt-0.5 text-[20px] font-extrabold tabular-nums text-ink">{formatCurrency(current)}</div>
              </div>
            </div>
            {top && <p className="mt-2 text-[12px] text-ink-2">Lo que más: <b className="text-ink">{top}</b></p>}

            <div className="mt-5">
              <GuideCta onClick={close}>{look.cta}</GuideCta>
            </div>
          </div>
        </div>
      </div>
    </dialog>,
    document.body,
  )
}
