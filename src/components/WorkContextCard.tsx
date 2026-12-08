'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { ArrowRight, Briefcase } from 'lucide-react'
import { useProfile } from '@/hooks/useProfile'
import { workProfileOf } from '@/lib/work-profiles'
import { WORK_ICONS, WorkTypeSheet } from './WorkTypePicker'

// Tarjeta del inicio que adapta la app al oficio de la persona. Si todavía no
// dijo a qué se dedica (cuentas de antes), se lo pregunta una vez; si ya lo
// dijo, le muestra los consejos de su trabajo hasta que toque "Entendido".

const PROMPT_KEY = 'meditron_work_prompt'
const TIPS_KEY = 'meditron_work_tips'

function readKey(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

function writeKey(key: string, value: string) {
  try {
    localStorage.setItem(key, value)
  } catch { /* sin almacenamiento: vuelve a salir la próxima vez */ }
}

interface WorkContextCardProps {
  readonly userId: string
  /** Abre la configuración de las compañías por hora (para revisar la tarifa) */
  readonly onConfigure: () => void
}

const cardClass = 'mt-6 rounded-2xl border border-ink/[0.09] bg-white p-4 shadow-[0_1px_2px_rgba(15,15,15,0.04)] animate-card-in'
const secondaryButton = 'rounded-lg px-3 py-2 text-[13px] font-semibold text-ink-2 transition-colors hover:bg-ink/[0.06] hover:text-ink touch-manipulation'
const primaryButton = 'inline-flex items-center gap-1.5 rounded-lg bg-brand px-3 py-2 text-[13px] font-semibold text-white transition-colors hover:bg-brand-dark touch-manipulation'

export function WorkContextCard({ userId, onConfigure }: WorkContextCardProps) {
  const router = useRouter()
  const profile = useProfile()
  const promptKey = `${PROMPT_KEY}:${userId}`
  const tipsKey = `${TIPS_KEY}:${userId}`
  const [promptDismissed, setPromptDismissed] = useState(() => readKey(promptKey) === 'dismissed')
  // Tipo de trabajo cuyos consejos ya leyó (al cambiar de oficio salen los nuevos)
  const [tipsSeen, setTipsSeen] = useState(() => readKey(tipsKey))
  const [picking, setPicking] = useState(false)

  if (!profile) return null
  const work = workProfileOf(profile.workType)

  const sheet = picking && (
    <WorkTypeSheet current={profile.workType} onClose={() => setPicking(false)} onSaved={() => setPicking(false)} />
  )

  if (!work) {
    if (promptDismissed) return sheet || null
    return (
      <section className={cardClass}>
        <div className="flex items-start gap-3">
          <span className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-xl bg-emerald-600/[0.1] text-emerald-600">
            <Briefcase className="h-5 w-5" />
          </span>
          <div className="min-w-0 flex-1">
            <h2 className="text-[15px] font-semibold text-ink">¿A qué te dedicas?</h2>
            <p className="mt-0.5 text-[13px] leading-relaxed text-ink-2">
              Dinos tu oficio y la app te muestra lo que te sirve para tu trabajo.
            </p>
          </div>
        </div>
        <div className="mt-3 flex justify-end gap-1.5">
          <button type="button" onClick={() => { writeKey(promptKey, 'dismissed'); setPromptDismissed(true) }} className={secondaryButton}>
            Ahora no
          </button>
          <button type="button" onClick={() => setPicking(true)} className={primaryButton}>
            Elegir mi trabajo
          </button>
        </div>
        {sheet}
      </section>
    )
  }

  if (tipsSeen === work.value) return null
  const Icon = WORK_ICONS[work.value]
  const dismissTips = () => {
    writeKey(tipsKey, work.value)
    setTipsSeen(work.value)
  }

  return (
    <section className={cardClass}>
      <div className="flex items-center gap-3">
        <span className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-xl bg-emerald-600/[0.1] text-emerald-600">
          <Icon className="h-5 w-5" />
        </span>
        <div className="min-w-0">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-ink-2">Para tu trabajo</div>
          <h2 className="truncate text-[15px] font-semibold text-ink">{work.label}</h2>
        </div>
      </div>
      <ul className="mt-3 space-y-2">
        {work.tips.map(tip => (
          <li key={tip} className="flex gap-2.5 text-[13px] leading-relaxed text-ink">
            <span className="mt-[7px] h-1.5 w-1.5 flex-shrink-0 rounded-full bg-emerald-600" />
            <span>{tip}</span>
          </li>
        ))}
      </ul>
      <div className="mt-3 flex justify-end gap-1.5">
        <button type="button" onClick={dismissTips} className={secondaryButton}>
          Entendido
        </button>
        {work.mainMode === 'payment' ? (
          <button type="button" onClick={() => { dismissTips(); router.push('/dashboard/payment') }} className={primaryButton}>
            Ir a Por Pago <ArrowRight className="h-3.5 w-3.5" />
          </button>
        ) : (
          <button type="button" onClick={() => { dismissTips(); onConfigure() }} className={primaryButton}>
            Revisar mi tarifa
          </button>
        )}
      </div>
    </section>
  )
}
