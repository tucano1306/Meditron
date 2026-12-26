'use client'

import { useEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'

// Deslizar el dedo a la izquierda o a la derecha sobre las pestañas de Por Hora
// y Por Pago (de la barra hacia abajo, hasta el final de la pantalla aunque la
// sección sea corta) pasa a la sección siguiente o a la anterior, igual que
// tocar su botón. Lo de adentro sigue al dedo y la nueva entra por el otro lado.
// No cambia si el dedo empieza en algo que ya se desliza de lado o en un campo
// para escribir, con una hoja abierta, junto al borde de la pantalla (ahí está
// el «atrás» de Android), al mantenerlo presionado o si va más hacia abajo que
// de lado (eso es para bajar por la lista, como siempre).

/** Para cambiar hay que arrastrar una parte del ancho... */
const COMMIT_SHARE = 0.22
const COMMIT_MIN_PX = 64
/** ...o hacer un movimiento rápido */
const FLICK_PX_PER_MS = 0.45
const FLICK_MIN_PX = 32
/** Lo que se mueve el dedo antes de saber si va de lado o hacia abajo */
const SLOP_PX = 10
/** De lado tiene que ganarle claramente a lo vertical */
const SIDEWAYS_RATIO = 1.2
/** Junto a los bordes, Android usa el gesto para «atrás» */
const EDGE_PX = 20
/** Mantener presionado (para seleccionar texto) no es deslizar */
const LONG_PRESS_MS = 500
/** Sin sección de ese lado: se estira poco, como una goma, y vuelve */
const RUBBER = 0.25
/** El dedo se quedó quieto antes de soltar: ya no cuenta la velocidad */
const STILL_MS = 100
const OUT_MS = 140
const IN_MS = 220
const BACK_MS = 200

/** Donde el dedo hace otra cosa */
const NO_SWIPE = [
  'input', 'textarea', 'select', '[contenteditable=""]', '[contenteditable="true"]', 'canvas', 'video',
  '[role="slider"]', '[role="listbox"]', '[data-no-swipe]', 'dialog', '[role="dialog"]', '[aria-modal="true"]',
].join(', ')
/** Con una hoja o ventana abierta no se cambia de sección */
const OPEN_OVERLAY = 'dialog[open], [aria-modal="true"]'

function reducedMotion(): boolean {
  return globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
}

/** Entre el dedo y el área, algo que ya se desliza de lado (una fila de botones, una tabla) */
function scrollsSideways(target: Element, area: Element): boolean {
  for (let el: Element | null = target; el && el !== area; el = el.parentElement) {
    if (el.scrollWidth > el.clientWidth + 1) {
      const overflow = getComputedStyle(el).overflowX
      if (overflow === 'auto' || overflow === 'scroll') return true
    }
  }
  return false
}

/** La animación que mueve cada panel, para cortarla si empieza otra */
const running = new WeakMap<HTMLElement, Animation>()

function play(panel: HTMLElement, frames: Keyframe[], duration: number, easing: string): Animation {
  running.get(panel)?.cancel()
  const animation = panel.animate(frames, { duration, easing, fill: 'forwards' })
  running.set(panel, animation)
  return animation
}

/** El panel en su lugar, sin nada encima */
function settle(panel: HTMLElement): void {
  running.get(panel)?.cancel()
  running.delete(panel)
  panel.style.transform = ''
  panel.style.opacity = ''
  panel.style.willChange = ''
}

/**
 * Pestañas que se cambian deslizando el dedo. `areaRef` va en el contenedor de
 * las pestañas (la barra y lo de adentro) y `panelRef` en lo que se mueve (los
 * paneles, sin la barra). `onChange` es lo mismo que hace tocar la pestaña.
 *
 * Mientras está en pantalla, lo de lado en la página es de aquí: bajar por la
 * lista lo sigue haciendo el navegador, y lo que se desliza de lado por dentro
 * (una fila con más cosas) también, pero el navegador ya no toma el mismo gesto
 * para volver a la página de antes (así no pasan las dos cosas a la vez).
 */
export function useSwipeTabs<T extends string>(tabs: readonly T[], value: T, onChange: (next: T) => void) {
  const [area, setArea] = useState<HTMLElement | null>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  // Lo último que se pintó, para leerlo en medio del gesto
  const latest = useRef({ tabs, value, onChange })
  useEffect(() => {
    latest.current = { tabs, value, onChange }
  })

  useEffect(() => {
    if (!area) return
    const startPanel = panelRef.current
    const page = document.body
    const pageTouch = page.style.touchAction
    page.style.touchAction = 'pan-y pinch-zoom'
    let phase: 'idle' | 'pending' | 'swipe' | 'ignore' = 'idle'
    /** Mientras sale una sección y entra la otra */
    let busy = false
    let startX = 0
    let startY = 0
    let startTime = 0
    let originX = 0
    let lastX = 0
    let lastTime = 0
    let velocity = 0
    let width = 1

    /** La sección de ese lado (dx < 0: la siguiente), si hay */
    const neighbor = (dx: number): T | null => {
      const { tabs: order, value: current } = latest.current
      const index = order.indexOf(current)
      if (index < 0) return null
      return order[index + (dx < 0 ? 1 : -1)] ?? null
    }

    /** Si la barra quedó arriba, fuera de la vista, se vuelve a ella */
    const showBar = () => {
      const margin = Number.parseFloat(getComputedStyle(area).scrollMarginTop) || 0
      if (area.getBoundingClientRect().top < margin - 1) area.scrollIntoView({ block: 'start', behavior: 'instant' })
    }

    const springBack = () => {
      const panel = panelRef.current
      if (!panel) return
      if (!panel.style.transform) {
        settle(panel)
        return
      }
      const from = { transform: panel.style.transform, opacity: panel.style.opacity || '1' }
      const animation = play(panel, [from, { transform: 'translate3d(0, 0, 0)', opacity: '1' }], BACK_MS, 'cubic-bezier(0.2, 0, 0, 1)')
      panel.style.transform = ''
      panel.style.opacity = ''
      animation.onfinish = () => {
        if (running.get(panel) === animation) settle(panel)
      }
    }

    /** step 1: a la siguiente (sale por la izquierda y entra por la derecha) */
    const commit = (next: T, step: number) => {
      const panel = panelRef.current
      if (!panel || reducedMotion()) {
        latest.current.onChange(next)
        showBar()
        return
      }
      busy = true
      const from = { transform: panel.style.transform || 'translate3d(0, 0, 0)', opacity: panel.style.opacity || '1' }
      const out = play(panel, [from, { transform: `translate3d(${-step * width}px, 0, 0)`, opacity: '0' }], OUT_MS, 'cubic-bezier(0.4, 0, 1, 1)')
      out.oncancel = () => {
        busy = false
      }
      out.onfinish = () => {
        // Al quitarla ya no avisa: si no, cortaría la entrada de la nueva
        out.oncancel = null
        // La sección nueva ya puesta antes de que entre
        flushSync(() => latest.current.onChange(next))
        showBar()
        panel.style.transform = ''
        panel.style.opacity = ''
        const enter = play(panel, [
          { transform: `translate3d(${step * width * 0.3}px, 0, 0)`, opacity: '0' },
          { transform: 'translate3d(0, 0, 0)', opacity: '1' },
        ], IN_MS, 'cubic-bezier(0, 0, 0.2, 1)')
        enter.onfinish = () => {
          if (running.get(panel) === enter) settle(panel)
          busy = false
        }
        enter.oncancel = () => {
          busy = false
        }
      }
    }

    const onStart = (event: TouchEvent) => {
      phase = 'idle'
      if (busy || event.touches.length !== 1) return
      const touch = event.touches[0]
      const target = event.target instanceof Element ? event.target : null
      if (!target || latest.current.tabs.length < 2) return
      // Arriba de la barra (los totales, Próximos) el dedo no cambia de sección
      if (touch.clientY < area.getBoundingClientRect().top) return
      if (touch.clientX < EDGE_PX || touch.clientX > globalThis.innerWidth - EDGE_PX) return
      if (document.querySelector(OPEN_OVERLAY) || target.closest(NO_SWIPE) || scrollsSideways(target, area)) return
      phase = 'pending'
      startX = touch.clientX
      startY = touch.clientY
      startTime = event.timeStamp
      width = area.clientWidth || globalThis.innerWidth
    }

    const onMove = (event: TouchEvent) => {
      if (phase !== 'pending' && phase !== 'swipe') return
      if (event.touches.length !== 1) {
        if (phase === 'swipe') springBack()
        phase = 'ignore'
        return
      }
      const touch = event.touches[0]
      if (phase === 'pending') {
        const dx = touch.clientX - startX
        const dy = touch.clientY - startY
        if (Math.abs(dx) < SLOP_PX && Math.abs(dy) < SLOP_PX) return
        const held = event.timeStamp - startTime > LONG_PRESS_MS
        const selecting = Boolean(globalThis.getSelection()?.toString())
        if (held || selecting || Math.abs(dx) <= Math.abs(dy) * SIDEWAYS_RATIO) {
          phase = 'ignore'
          return
        }
        phase = 'swipe'
        originX = touch.clientX
        lastX = touch.clientX
        lastTime = event.timeStamp
        velocity = 0
        return
      }
      const elapsed = event.timeStamp - lastTime
      if (elapsed > 0) velocity = 0.8 * ((touch.clientX - lastX) / elapsed) + 0.2 * velocity
      lastX = touch.clientX
      lastTime = event.timeStamp
      const panel = panelRef.current
      if (!panel || reducedMotion()) return
      const offset = touch.clientX - originX
      const open = neighbor(offset) !== null
      const shown = open ? offset : offset * RUBBER
      running.get(panel)?.cancel()
      running.delete(panel)
      panel.style.willChange = 'transform'
      panel.style.transform = `translate3d(${shown}px, 0, 0)`
      panel.style.opacity = open ? String(1 - Math.min(Math.abs(shown) / width, 1) * 0.35) : ''
    }

    const onEnd = (event: TouchEvent) => {
      if (phase !== 'swipe') {
        phase = 'idle'
        return
      }
      phase = 'idle'
      const touch = event.changedTouches[0]
      const offset = (touch?.clientX ?? lastX) - originX
      if (event.timeStamp - lastTime > STILL_MS) velocity = 0
      const next = neighbor(offset)
      const far = Math.abs(offset) >= Math.max(COMMIT_MIN_PX, width * COMMIT_SHARE)
      const flick = Math.abs(offset) >= FLICK_MIN_PX && Math.abs(velocity) >= FLICK_PX_PER_MS && Math.sign(velocity) === Math.sign(offset)
      if (next !== null && (far || flick)) commit(next, offset < 0 ? 1 : -1)
      else springBack()
    }

    const onCancel = () => {
      if (phase === 'swipe') springBack()
      phase = 'idle'
    }

    // En todo el documento (sin frenar el desplazamiento): debajo de una sección
    // corta también se puede deslizar
    document.addEventListener('touchstart', onStart, { passive: true })
    document.addEventListener('touchmove', onMove, { passive: true })
    document.addEventListener('touchend', onEnd, { passive: true })
    document.addEventListener('touchcancel', onCancel, { passive: true })
    return () => {
      document.removeEventListener('touchstart', onStart)
      document.removeEventListener('touchmove', onMove)
      document.removeEventListener('touchend', onEnd)
      document.removeEventListener('touchcancel', onCancel)
      page.style.touchAction = pageTouch
      if (startPanel) settle(startPanel)
    }
  }, [area])

  return { areaRef: setArea, panelRef }
}
