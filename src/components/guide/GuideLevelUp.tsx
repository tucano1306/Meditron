'use client'

import { createPortal } from 'react-dom'
import { ArrowRight, Check, Star, Trophy } from 'lucide-react'
import type { GuideStep } from '@/lib/guide'
import { Confetti } from './Confetti'
import { GUIDE_BACKDROP, GUIDE_DIALOG, GuideCta, GuideRays, GuideSparks } from './GuideFx'
import { GUIDE_ICONS } from './icons'

// Festejo al completar un nivel: papelitos, la medalla del nivel, una estrella
// por nivel hecho y la siguiente misión a un toque. Al completar el último,
// un trofeo.

interface GuideLevelUpProps {
  /** Nivel recién completado */
  readonly step: GuideStep
  readonly steps: readonly GuideStep[]
  /** Niveles hechos, contando este */
  readonly doneCount: number
  /** Siguiente misión (null: completó el camino) */
  readonly next: GuideStep | null
  readonly onNext: () => void
  readonly onClose: () => void
}

export function GuideLevelUp({ step, steps, doneCount, next, onNext, onClose }: GuideLevelUpProps) {
  const finished = next === null
  const level = steps.findIndex(s => s.id === step.id) + 1
  const Icon = finished ? Trophy : GUIDE_ICONS[step.id]
  const NextIcon = next ? GUIDE_ICONS[next.id] : null

  return createPortal(
    <dialog open aria-label={finished ? 'Completaste la guía' : `Nivel ${level} completado`} className={GUIDE_DIALOG}>
      <div className={GUIDE_BACKDROP} />
      <Confetti count={finished ? 60 : 32} />

      <div className="relative w-full max-w-sm animate-guide-pop">
        <div className="overflow-hidden rounded-[28px] bg-white shadow-2xl">
          <div className="relative flex h-40 items-center justify-center overflow-hidden bg-hero">
            <GuideRays />
            <GuideSparks />
            <span className={`relative flex h-24 w-24 items-center justify-center rounded-full shadow-xl animate-guide-badge ${finished ? 'bg-amber-400' : 'bg-white'}`}>
              <Icon className={`h-11 w-11 ${finished ? 'text-amber-950' : 'text-brand'}`} strokeWidth={2} />
              {!finished && (
                <span className="absolute -bottom-1 -right-1 flex h-8 w-8 items-center justify-center rounded-full bg-emerald-500 text-white ring-4 ring-white">
                  <Check className="h-4 w-4" strokeWidth={3} />
                </span>
              )}
            </span>
          </div>

          <div className="px-6 pb-6 pt-5 text-center">
            <div className="text-[12px] font-extrabold uppercase tracking-wider text-amber-600">
              {finished ? '¡Camino completado!' : `Nivel ${level} completado`}
            </div>
            <h2 className="mt-1 text-[24px] font-extrabold leading-tight tracking-tight text-ink">
              {finished ? '¡Ya eres pro!' : step.doneTitle}
            </h2>
            <p className="mt-2 text-[14px] leading-relaxed text-ink-2">
              {finished ? 'Ya sabes usar todo lo importante de la app. ¡A trabajar y a ganar!' : step.reward}
            </p>

            {/* Una estrella por nivel hecho */}
            <div className="mt-4 flex items-center justify-center gap-1.5" aria-label={`${doneCount} de ${steps.length} niveles`}>
              {steps.map((s, i) => (
                <Star
                  key={s.id}
                  className={`h-6 w-6 ${i < doneCount ? 'fill-amber-400 text-amber-400 animate-guide-badge' : 'text-ink/[0.15]'}`}
                  style={i < doneCount ? { animationDelay: `${0.3 + i * 0.1}s` } : undefined}
                />
              ))}
            </div>

            {next && NextIcon && (
              <div className="mt-5 flex items-center gap-3 rounded-2xl bg-brand/[0.06] p-3 text-left">
                <span className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-xl bg-brand-gradient text-white shadow-hero">
                  <NextIcon className="h-5 w-5" />
                </span>
                <span className="min-w-0">
                  <span className="block text-[11px] font-bold uppercase tracking-wide text-brand">Siguiente misión</span>
                  <span className="block truncate text-[15px] font-bold text-ink">{next.title}</span>
                  <span className="block text-[12px] leading-snug text-ink-2">{next.hint}</span>
                </span>
              </div>
            )}

            <div className="mt-5">
              {next ? (
                <GuideCta onClick={onNext}>Siguiente misión <ArrowRight className="h-5 w-5" /></GuideCta>
              ) : (
                <GuideCta onClick={onClose}>¡Genial!</GuideCta>
              )}
            </div>
            {next && (
              <button type="button" onClick={onClose} className="mt-3 text-[13px] font-semibold text-ink-2 transition-colors hover:text-ink touch-manipulation">
                Más tarde
              </button>
            )}
          </div>
        </div>
      </div>
    </dialog>,
    document.body,
  )
}
