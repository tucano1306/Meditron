'use client'

import { createPortal } from 'react-dom'
import { X, type LucideIcon } from 'lucide-react'
import type { GuideStep } from '@/lib/guide'
import { Confetti } from './Confetti'
import { GUIDE_BACKDROP, GUIDE_DIALOG, GuideCta, GuideRays, GuideSparks } from './GuideFx'
import { GUIDE_ICONS } from './icons'

// Bienvenida de la persona nueva: papelitos, rayos que giran detrás del ícono
// de su oficio, un saludo corto y los niveles que le esperan. Un toque y empieza.

interface GuideWelcomeProps {
  readonly name: string
  readonly icon: LucideIcon
  readonly steps: readonly GuideStep[]
  readonly onStart: () => void
  readonly onClose: () => void
}

export function GuideWelcome({ name, icon: Icon, steps, onStart, onClose }: GuideWelcomeProps) {
  return createPortal(
    <dialog open aria-label="Bienvenida" className={GUIDE_DIALOG}>
      <div className={GUIDE_BACKDROP} />
      <Confetti count={40} />

      <div className="relative w-full max-w-sm animate-guide-pop">
        <button
          type="button"
          onClick={onClose}
          aria-label="Cerrar"
          className="absolute -right-2 -top-3 z-10 flex h-9 w-9 items-center justify-center rounded-full bg-white text-ink-2 shadow-lg transition-colors hover:text-ink touch-manipulation"
        >
          <X className="h-4 w-4" />
        </button>

        <div className="overflow-hidden rounded-[28px] bg-white shadow-2xl">
          <div className="relative flex h-44 items-center justify-center overflow-hidden bg-hero">
            <GuideRays />
            <GuideSparks />
            <span className="relative flex h-24 w-24 items-center justify-center rounded-full bg-white shadow-xl animate-guide-float">
              <Icon className="h-11 w-11 text-brand" strokeWidth={2} />
            </span>
            <span className="absolute bottom-3 rounded-full bg-amber-400 px-3 py-1 text-[11px] font-extrabold uppercase tracking-wider text-amber-950 shadow animate-guide-badge">
              Te damos la bienvenida
            </span>
          </div>

          <div className="px-6 pb-6 pt-5 text-center">
            <h2 className="text-[26px] font-extrabold leading-tight tracking-tight text-ink">¡Hola{name ? `, ${name}` : ''}!</h2>
            <p className="mt-2 text-[14px] leading-relaxed text-ink-2">
              Qué bueno tenerte aquí. Te llevamos paso a paso para que le saques todo a la app. ¡Esperamos que la disfrutes!
            </p>

            {/* Los niveles que le esperan */}
            <div className="mt-5 flex items-center justify-center gap-2">
              {steps.map((step, i) => {
                const StepIcon = GUIDE_ICONS[step.id]
                return (
                  <span
                    key={step.id}
                    className="flex h-9 w-9 items-center justify-center rounded-full bg-brand/[0.1] text-brand animate-guide-badge"
                    style={{ animationDelay: `${0.35 + i * 0.12}s` }}
                  >
                    <StepIcon className="h-4 w-4" />
                  </span>
                )
              })}
            </div>
            <p className="mt-2 text-[12px] font-semibold text-ink-3">{steps.length} niveles cortos para empezar</p>

            <div className="mt-5">
              <GuideCta onClick={onStart}>¡Empecemos!</GuideCta>
            </div>
            <button type="button" onClick={onClose} className="mt-3 text-[13px] font-semibold text-ink-2 transition-colors hover:text-ink touch-manipulation">
              Explorar por mi cuenta
            </button>
          </div>
        </div>
      </div>
    </dialog>,
    document.body,
  )
}
