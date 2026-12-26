'use client'

import { useEffect, useSyncExternalStore } from 'react'
import { Check, CircleAlert } from 'lucide-react'

// Aviso arriba, por encima de todo (también de las hojas abiertas): "Se
// guardó: horario y nota" o "No se guardó: …". Sigue a la vista aunque la
// hoja que lo pidió se cierre. Se monta una vez en el layout (NoticeHost).

type Tone = 'ok' | 'error'
interface Notice { readonly id: number; readonly text: string; readonly tone: Tone }

let current: Notice | null = null
let nextId = 0
const listeners = new Set<() => void>()

function emit() {
  for (const listener of listeners) listener()
}

/** Muestra el aviso (reemplaza al anterior) */
export function notify(text: string, tone: Tone = 'ok'): void {
  nextId += 1
  current = { id: nextId, text, tone }
  emit()
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

const OK_MS = 4000
const ERROR_MS = 7000

export function NoticeHost() {
  const notice = useSyncExternalStore(subscribe, () => current, () => null)

  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => {
      if (current?.id !== notice.id) return
      current = null
      emit()
    }, notice.tone === 'error' ? ERROR_MS : OK_MS)
    return () => clearTimeout(timer)
  }, [notice])

  if (!notice) return null
  return (
    <div
      role={notice.tone === 'error' ? 'alert' : 'status'}
      className="pointer-events-none fixed inset-x-0 top-0 z-[10002] flex justify-center px-4 pt-[max(0.75rem,env(safe-area-inset-top))]"
    >
      <div key={notice.id} className="keep-light pointer-events-auto flex max-w-md items-center gap-2.5 rounded-2xl bg-ink px-4 py-3 dark:ring-1 dark:ring-white/10 text-[13px] text-white shadow-xl animate-fade-in">
        {notice.tone === 'ok'
          ? <Check className="h-4 w-4 flex-shrink-0 text-emerald-300" aria-hidden />
          : <CircleAlert className="h-4 w-4 flex-shrink-0 text-red-300" aria-hidden />}
        <span className="min-w-0">{notice.text}</span>
      </div>
    </div>
  )
}
