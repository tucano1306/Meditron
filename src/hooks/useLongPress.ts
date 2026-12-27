'use client'

import { useEffect, useRef, type MouseEvent, type PointerEvent } from 'react'

// Mantener presionado algo que también se toca (una ficha de compañía): a medio
// segundo sin mover el dedo llama a onHold, con una vibración corta. Deslizar no
// cuenta (el dedo se movió, o el navegador se puso a mover la lista), y el clic
// que llega al soltar no hace lo del toque normal.
// Android, al mantener presionado, manda su propio aviso (contextmenu): su menú
// no sale y abre el nuestro, si no se abrió ya. En la compu, el clic derecho.

const HOLD_MS = 500
/** Lo que se puede mover el dedo sin que deje de contar */
const MOVE_PX = 10
/** Un clic hasta este tiempo después de soltar es el de la misma pulsación */
const AFTER_RELEASE_MS = 800

export interface LongPressHandlers {
  readonly onPointerDown: (e: PointerEvent<HTMLElement>) => void
  readonly onPointerMove: (e: PointerEvent<HTMLElement>) => void
  readonly onPointerUp: () => void
  readonly onPointerCancel: () => void
  readonly onPointerLeave: () => void
  readonly onContextMenu: (e: MouseEvent<HTMLElement>) => void
  readonly onClickCapture: (e: MouseEvent<HTMLElement>) => void
}

export function useLongPress(onHold: (() => void) | undefined): LongPressHandlers {
  const holdRef = useRef(onHold)
  useEffect(() => { holdRef.current = onHold })
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const origin = useRef<{ x: number; y: number } | null>(null)
  // La pulsación de ahora: si ya abrió el menú y cuándo se soltó
  const press = useRef<{ held: boolean; releasedAt: number | null }>({ held: false, releasedAt: null })

  const stop = () => {
    if (timer.current !== null) clearTimeout(timer.current)
    timer.current = null
    origin.current = null
  }
  useEffect(() => () => { if (timer.current !== null) clearTimeout(timer.current) }, [])

  const hold = () => {
    stop()
    const run = holdRef.current
    if (!run) return
    press.current = { held: true, releasedAt: null }
    try { navigator.vibrate?.(15) } catch { /* sin vibración */ }
    run()
  }
  // El clic (o el contextmenu de Android) es de la pulsación que ya abrió el menú
  const sameHold = () => {
    const { held, releasedAt } = press.current
    return held && (releasedAt === null || Date.now() - releasedAt < AFTER_RELEASE_MS)
  }
  const release = () => {
    stop()
    if (press.current.held && press.current.releasedAt === null) press.current.releasedAt = Date.now()
  }

  return {
    onPointerDown: e => {
      stop()
      press.current = { held: false, releasedAt: null }
      // El clic derecho llega como contextmenu
      if (!holdRef.current || (e.pointerType === 'mouse' && e.button !== 0)) return
      origin.current = { x: e.clientX, y: e.clientY }
      timer.current = setTimeout(hold, HOLD_MS)
    },
    onPointerMove: e => {
      const from = origin.current
      if (from && Math.hypot(e.clientX - from.x, e.clientY - from.y) > MOVE_PX) stop()
    },
    onPointerUp: release,
    onPointerCancel: release,
    onPointerLeave: release,
    onContextMenu: e => {
      if (!holdRef.current) return
      e.preventDefault()
      if (!sameHold()) hold()
    },
    onClickCapture: e => {
      if (!sameHold()) return
      press.current = { held: false, releasedAt: null }
      e.preventDefault()
      e.stopPropagation()
    },
  }
}
