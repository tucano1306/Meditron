'use client'

import { useEffect, useRef } from 'react'

/**
 * Escape en una ventana abierta encima de otra: cierra solo esta. Va en captura
 * en el documento: los selectores y hojas que abra ella escuchan antes (en
 * window) y la ventana de abajo, que escucha después, no se entera.
 */
export function useStackedEscape(active: boolean, onEscape: () => void): void {
  const handler = useRef(onEscape)
  useEffect(() => { handler.current = onEscape })
  useEffect(() => {
    if (!active) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.stopPropagation()
      handler.current()
    }
    document.addEventListener('keydown', onKey, true)
    return () => document.removeEventListener('keydown', onKey, true)
  }, [active])
}
