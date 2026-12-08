'use client'

import { ArrowRight, Check, Clock, DollarSign, Lock, X } from 'lucide-react'
import { GUIDE_MISSION_TARGET, type GuideMode } from '@/lib/guide'
import { useGuide } from './GuideProvider'
import { GUIDE_ICONS } from './icons'

// La misión que sigue en la guía para empezar. En el inicio, con el camino de
// niveles; en Por Pago y Por Hora, una franja corta. Desaparece al completar
// el camino o al esconderla (se vuelve a abrir en Configuración).

interface GuideCardProps {
  /** Franja corta para Por Pago y Por Hora */
  readonly compact?: boolean
  /** Cómo le pagan, si la compañía se crea desde esta pantalla */
  readonly companyMode?: GuideMode
}

export function GuideCard({ compact = false, companyMode }: GuideCardProps) {
  const guide = useGuide()
  if (!guide || guide.hidden || !guide.current) return null
  const { steps, done, current, doneCount, start, setHidden } = guide
  const level = steps.findIndex(step => step.id === current.id) + 1
  const Icon = GUIDE_ICONS[current.id]
  const progress = Math.round((doneCount / steps.length) * 100)
  const choosing = current.id === 'company' && !companyMode

  if (compact) {
    return (
      <div data-guide={GUIDE_MISSION_TARGET} className="flex items-center gap-1 rounded-2xl bg-white p-1.5 pr-1 shadow-sm ring-1 ring-brand/[0.15] animate-card-in">
        <button
          type="button"
          onClick={() => start(current.id, current.id === 'company' ? companyMode : undefined)}
          className="flex min-w-0 flex-1 items-center gap-3 rounded-xl p-1.5 text-left transition-colors hover:bg-brand/[0.04] touch-manipulation"
        >
          <span className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-xl bg-brand-gradient text-white shadow-hero">
            <Icon className="h-5 w-5" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-[10px] font-extrabold uppercase tracking-wider text-brand">Misión {level} de {steps.length}</span>
            <span className="block truncate text-[14px] font-bold text-ink">{current.title}</span>
            <span className="mt-1 block h-1 overflow-hidden rounded-full bg-brand/[0.12]">
              <span className="block h-full rounded-full bg-brand-gradient transition-[width] duration-700" style={{ width: `${progress}%` }} />
            </span>
          </span>
          <span className="flex flex-shrink-0 items-center gap-1 rounded-full bg-brand-gradient px-3 py-1.5 text-[12px] font-bold text-white">
            Vamos <ArrowRight className="h-3.5 w-3.5" />
          </span>
        </button>
        <button type="button" onClick={() => setHidden(true)} aria-label="Esconder la guía" className="flex-shrink-0 rounded-lg p-1.5 text-ink-3 transition-colors hover:bg-ink/[0.06] hover:text-ink touch-manipulation">
          <X className="h-4 w-4" />
        </button>
      </div>
    )
  }

  return (
    <section className="mt-6 overflow-hidden rounded-3xl bg-white shadow-sm ring-1 ring-ink/[0.06] animate-card-in">
      {/* El camino: un círculo por nivel */}
      <div className="relative bg-hero px-5 pb-5 pt-4 text-white">
        <div className="flex items-center gap-2">
          <span className="text-[12px] font-extrabold uppercase tracking-wider text-white/85">Tu camino</span>
          <span className="rounded-full bg-white/20 px-2 py-0.5 text-[11px] font-bold tabular-nums">{doneCount} de {steps.length}</span>
          <button type="button" onClick={() => setHidden(true)} aria-label="Esconder la guía" className="-mr-2 ml-auto rounded-lg p-1.5 text-white/70 transition-colors hover:bg-white/15 hover:text-white touch-manipulation">
            <X className="h-4 w-4" />
          </button>
        </div>
        <ol className="relative mt-4 flex items-center justify-between">
          {/* La línea llega hasta la misión que sigue */}
          <span aria-hidden className="absolute inset-x-5 top-1/2 h-1 -translate-y-1/2 rounded-full bg-white/20" />
          <span aria-hidden className="absolute left-5 top-1/2 h-1 -translate-y-1/2 rounded-full bg-white transition-[width] duration-700" style={{ width: `calc((100% - 2.5rem) * ${(level - 1) / Math.max(1, steps.length - 1)})` }} />
          {steps.map((step, i) => {
            const StepIcon = GUIDE_ICONS[step.id]
            const isDone = done[step.id]
            const isCurrent = step.id === current.id
            let tone = 'bg-white/15 text-white/60'
            if (isDone) tone = 'bg-white text-brand'
            else if (isCurrent) tone = 'bg-amber-400 text-amber-950 ring-4 ring-white/40 animate-guide-float'
            return (
              <li key={step.id} className="relative" aria-label={`Nivel ${i + 1}: ${step.title}${isDone ? ', hecho' : ''}`}>
                <span className={`flex h-10 w-10 items-center justify-center rounded-full shadow-sm ${tone}`}>
                  {isDone ? <Check className="h-5 w-5" strokeWidth={3} /> : isCurrent ? <StepIcon className="h-5 w-5" /> : <Lock className="h-4 w-4" />}
                </span>
              </li>
            )
          })}
        </ol>
      </div>

      {/* La misión que sigue */}
      <div data-guide={GUIDE_MISSION_TARGET} className="p-4">
        <div className="flex items-center gap-3">
          <span className="flex h-12 w-12 flex-shrink-0 items-center justify-center rounded-2xl bg-brand-gradient text-white shadow-hero">
            <Icon className="h-6 w-6" />
          </span>
          <div className="min-w-0">
            <div className="text-[11px] font-extrabold uppercase tracking-wider text-brand">Misión {level}</div>
            <h2 className="truncate text-[17px] font-bold text-ink">{current.title}</h2>
            <p className="text-[13px] leading-snug text-ink-2">{current.hint}</p>
          </div>
        </div>
        {choosing ? (
          <div className="mt-4 grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => start('company', 'hourly')}
              className="flex flex-col items-center gap-1 rounded-2xl border border-ink/[0.12] bg-white px-2 py-3 text-center transition-colors hover:border-brand/[0.4] hover:bg-brand/[0.04] touch-manipulation"
            >
              <Clock className="h-5 w-5 text-brand" />
              <span className="text-[14px] font-bold text-ink">Por hora</span>
              <span className="text-[11px] leading-tight text-ink-2">Tarifa y overtime</span>
            </button>
            <button
              type="button"
              onClick={() => start('company', 'payment')}
              className="flex flex-col items-center gap-1 rounded-2xl border border-ink/[0.12] bg-white px-2 py-3 text-center transition-colors hover:border-brand/[0.4] hover:bg-brand/[0.04] touch-manipulation"
            >
              <DollarSign className="h-5 w-5 text-brand" />
              <span className="text-[14px] font-bold text-ink">Por viaje</span>
              <span className="text-[11px] leading-tight text-ink-2">Por día, trabajo o %</span>
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => start(current.id, current.id === 'company' ? companyMode : undefined)}
            className="mt-4 flex w-full items-center justify-center gap-2 rounded-full bg-brand-gradient py-3 text-[15px] font-bold text-white shadow-hero transition-transform active:scale-[0.98] touch-manipulation"
          >
            ¡Vamos! <ArrowRight className="h-4 w-4" />
          </button>
        )}
      </div>
    </section>
  )
}
