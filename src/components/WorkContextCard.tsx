'use client'

import { useState } from 'react'
import { Briefcase } from 'lucide-react'
import { useProfile } from '@/hooks/useProfile'
import { workProfileOf } from '@/lib/work-profiles'
import { WorkTypeSheet } from './WorkTypePicker'

// Tarjeta del inicio para las cuentas de antes que todavía no dijeron a qué se
// dedican: se lo pregunta una vez. Quien ya lo dijo tiene la guía para empezar.

const PROMPT_KEY = 'meditron_work_prompt'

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

const cardClass = 'mt-6 rounded-2xl border border-ink/[0.09] bg-white p-4 shadow-[0_1px_2px_rgba(15,15,15,0.04)] animate-card-in'
const secondaryButton = 'rounded-lg px-3 py-2 text-[13px] font-semibold text-ink-2 transition-colors hover:bg-ink/[0.06] hover:text-ink touch-manipulation'
const primaryButton = 'inline-flex items-center gap-1.5 rounded-lg bg-brand px-3 py-2 text-[13px] font-semibold text-white transition-colors hover:bg-brand-dark touch-manipulation'

export function WorkContextCard({ userId }: { readonly userId: string }) {
  const profile = useProfile()
  const promptKey = `${PROMPT_KEY}:${userId}`
  const [promptDismissed, setPromptDismissed] = useState(() => readKey(promptKey) === 'dismissed')
  const [picking, setPicking] = useState(false)

  if (!profile || workProfileOf(profile.workType)) return null

  const sheet = picking && (
    <WorkTypeSheet current={profile.workType} onClose={() => setPicking(false)} onSaved={() => setPicking(false)} />
  )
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
