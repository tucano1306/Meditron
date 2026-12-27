'use client'

import { Camera, ChevronRight, PenLine, Plus } from 'lucide-react'

// «Agregar trabajo» cuando es lo principal de la compañía (las de % del viaje y
// las que no usan cronómetro): grande y verde (el color de agregar), con el +
// en un círculo que late y un brillo que lo cruza de vez en cuando, para
// encontrarlo de un vistazo. Con «reducir movimiento» en el teléfono se queda
// quieto (globals.css). keep-light: el círculo sigue blanco en modo oscuro.

interface AddJobButtonProps {
  /** Se puede subir la captura del viaje; si no, se anota a mano */
  readonly capture: boolean
  /** Debajo del título cuando se anota a mano (p. ej. la compañía) */
  readonly detail?: string
  readonly onClick: () => void
}

export function AddJobButton({ capture, detail, onClick }: AddJobButtonProps) {
  return (
    <button
      type="button"
      data-guide="add-job"
      onClick={onClick}
      className="keep-light relative flex w-full items-center gap-3.5 overflow-hidden rounded-2xl bg-[#047857] px-4 py-4 text-left text-white shadow-[0_10px_20px_-12px_rgb(4_120_87/0.8)] transition-transform active:scale-[0.97] touch-manipulation"
    >
      <span aria-hidden className="add-job-sheen pointer-events-none absolute inset-y-0 left-0 w-1/3" />
      <span className="relative flex h-14 w-14 flex-shrink-0 items-center justify-center">
        <span aria-hidden className="add-job-ping absolute inset-0 rounded-full bg-white/50" />
        <span className="relative flex h-14 w-14 items-center justify-center rounded-full bg-white text-[#047857] shadow-lg shadow-black/20">
          <Plus className="h-8 w-8" strokeWidth={3} />
        </span>
      </span>
      <span className="relative min-w-0 flex-1">
        <span className="block text-[19px] font-bold leading-tight">Agregar trabajo</span>
        <span className="mt-1 flex min-w-0 items-center gap-1.5 text-[13px] text-white/90">
          {capture ? (
            <>
              <Camera className="h-3.5 w-3.5 flex-shrink-0" />
              <span>Captura</span>
              <span className="text-white/60">o</span>
              <PenLine className="h-3.5 w-3.5 flex-shrink-0" />
              <span>a mano</span>
            </>
          ) : (
            <>
              <PenLine className="h-3.5 w-3.5 flex-shrink-0" />
              <span className="truncate">{detail ?? 'A mano'}</span>
            </>
          )}
        </span>
      </span>
      <ChevronRight className="relative h-6 w-6 flex-shrink-0 text-white/85" />
    </button>
  )
}
