'use client'

import { useEffect, useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { ArrowLeft, X } from 'lucide-react'

// Hoja que sube desde abajo en el teléfono y queda centrada en pantallas
// grandes, con el mismo estilo que las demás hojas de la app. Escape y tocar
// fuera la cierran; una hoja abierta encima de otra se cierra primero.

interface BottomSheetProps {
  readonly title: string
  readonly subtitle?: string
  readonly onClose: () => void
  /** Flecha para volver al paso anterior */
  readonly onBack?: () => void
  /** Barra de botones fija abajo */
  readonly footer?: ReactNode
  /** Encima de otra hoja */
  readonly stacked?: boolean
  /** Mientras guarda no se cierra tocando fuera */
  readonly locked?: boolean
  readonly wide?: boolean
  readonly children: ReactNode
}

export function BottomSheet({ title, subtitle, onClose, onBack, footer, stacked = false, locked = false, wide = false, children }: BottomSheetProps) {
  const closeRef = useRef(onClose)
  const lockedRef = useRef(locked)
  useEffect(() => {
    closeRef.current = onClose
    lockedRef.current = locked
  })

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || lockedRef.current) return
      e.stopPropagation()
      closeRef.current()
    }
    // En captura: la hoja de arriba se entera primero y no deja pasar la tecla
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])

  return createPortal(
    <dialog
      open
      aria-label={title}
      className={`fixed inset-0 m-0 flex h-full max-h-none w-full max-w-none items-end justify-center border-0 bg-transparent p-0 sm:items-center ${stacked ? 'z-[10000]' : 'z-[9999]'}`}
    >
      <button type="button" aria-label="Cerrar" className="absolute inset-0 bg-black/50 animate-fade-in-backdrop" onClick={() => { if (!locked) onClose() }} />
      <div className={`relative flex max-h-[94dvh] w-full flex-col rounded-t-3xl bg-white shadow-2xl animate-slide-up-modal sm:max-h-[90dvh] sm:rounded-2xl ${wide ? 'max-w-lg' : 'max-w-md'}`}>
        <div className="flex justify-center pt-2 sm:hidden"><span className="h-1 w-10 rounded-full bg-[rgba(55,53,47,0.2)]" /></div>
        <div className="flex items-start gap-2 border-b border-[rgba(55,53,47,0.09)] px-5 pb-3 pt-3 sm:pt-5">
          {onBack && (
            <button type="button" onClick={onBack} disabled={locked} aria-label="Volver" className="-ml-2 rounded-lg p-1.5 text-[#787774] hover:bg-[rgba(55,53,47,0.08)] disabled:opacity-40">
              <ArrowLeft className="h-4 w-4" />
            </button>
          )}
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-[17px] font-bold text-[#37352f]">{title}</h2>
            {subtitle && <p className="truncate text-[12px] text-[#787774]">{subtitle}</p>}
          </div>
          <button type="button" onClick={onClose} disabled={locked} aria-label="Cerrar" className="rounded-xl bg-[rgba(55,53,47,0.06)] p-2 text-[#787774] hover:bg-[rgba(55,53,47,0.12)] disabled:opacity-40">
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className={`flex-1 overflow-y-auto px-5 py-5 ${footer ? '' : 'pb-safe'}`}>{children}</div>
        {footer && <div className="flex gap-2 border-t border-[rgba(55,53,47,0.09)] px-5 py-4 pb-safe">{footer}</div>}
      </div>
    </dialog>,
    document.body
  )
}
