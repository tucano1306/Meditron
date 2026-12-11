'use client'

import { Check, CircleAlert, Loader2 } from 'lucide-react'
import { listLabel } from '@/lib/auto-save'

// Barra de abajo de las pantallas de editar (en lugar del botón Guardar): dice
// qué se guardará al salir y, si no se pudo, por qué, con salir sin guardar.

interface AutoSaveBarProps {
  /** Lo que cambió (se guarda al salir) */
  readonly changes: readonly string[]
  readonly saving: boolean
  /** Por qué no se podría guardar como está ahora */
  readonly blocked: string | null
  /** Se intentó salir y no se guardó: el motivo */
  readonly problem: string | null
  readonly onDiscard: () => void
  readonly onKeepEditing: () => void
}

export function AutoSaveBar({ changes, saving, blocked, problem, onDiscard, onKeepEditing }: AutoSaveBarProps) {
  if (problem) {
    return (
      <div className="w-full space-y-2" role="alert">
        <p className="flex items-start gap-2 rounded-lg border border-[#fecaca] bg-[#fef2f2] px-3 py-2 text-[13px] text-[#dc2626]">
          <CircleAlert className="mt-0.5 h-4 w-4 flex-shrink-0" aria-hidden />
          <span>No se guardó: {problem}</span>
        </p>
        <div className="grid grid-cols-2 gap-2">
          <button type="button" onClick={onDiscard} className="rounded-xl bg-ink/[0.06] py-2.5 text-[13px] font-semibold text-ink-2 hover:bg-ink/[0.1] touch-manipulation">
            Salir sin guardar
          </button>
          <button type="button" onClick={onKeepEditing} className="rounded-xl bg-brand-gradient py-2.5 text-[13px] font-semibold text-white touch-manipulation">
            Seguir editando
          </button>
        </div>
      </div>
    )
  }

  let content: React.ReactNode = 'Los cambios se guardan solos al salir'
  if (saving) content = <><Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> Guardando…</>
  else if (changes.length > 0 && blocked) content = <span className="text-amber-700">{blocked}</span>
  else if (changes.length > 0) content = <><Check className="h-3.5 w-3.5 flex-shrink-0 text-emerald-600" aria-hidden /> <span>Se guarda al salir: {listLabel(changes)}</span></>
  return <p aria-live="polite" className="flex w-full items-center justify-center gap-1.5 py-1 text-center text-[12px] text-ink-2">{content}</p>
}
