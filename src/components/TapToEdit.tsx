'use client'

import type { ReactNode } from 'react'
import { Pencil } from 'lucide-react'

// Una tarjeta (o fila) con información que anotó el usuario: al tocarla se abre
// su edición. Sin `onEdit` es una tarjeta normal. Dentro no debe haber otros
// botones; si los hay, envolver solo la parte que se lee. `className` lleva el
// display (block, flex…): el botón no trae uno propio.

interface TapToEditProps {
  readonly onEdit?: () => void
  /** Para lectores de pantalla, p. ej. "Editar el horario" */
  readonly label: string
  readonly className?: string
  /** Lo que señala la guía (atributo data-guide) */
  readonly guide?: string
  readonly children: ReactNode
}

export function TapToEdit({ onEdit, label, className = '', guide, children }: TapToEditProps) {
  if (!onEdit) return <div className={className} data-guide={guide}>{children}</div>
  return (
    <button
      type="button"
      onClick={onEdit}
      data-guide={guide}
      className={`w-full text-left transition-[filter,transform] active:scale-[0.99] active:brightness-95 touch-manipulation ${className}`}
    >
      {children}
      <span className="sr-only">{label}</span>
    </button>
  )
}

/** Lapicito discreto que avisa que se puede tocar para editar */
export function EditHint({ className = '' }: { readonly className?: string }) {
  return <Pencil aria-hidden className={`h-3 w-3 flex-shrink-0 text-ink-4 ${className}`} />
}
