'use client'

import { useEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'

// Deslizar el dedo a la izquierda o a la derecha sobre las pestañas de Por Hora
// y Por Pago (de la barra hacia abajo, hasta el final de la pantalla aunque la
// sección sea corta) pasa a la sección siguiente o a la anterior, igual que
// tocar su botón. Lo de adentro sigue al dedo y, al soltar, la sección que sale
// y la que entra se mueven pegadas (como las páginas de una app del teléfono),
// con la velocidad que traía el dedo.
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
/** Lo que tarda en terminar de pasar al soltar (según la velocidad del dedo) */
const SETTLE_MIN_MS = 200
const SETTLE_MAX_MS = 320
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

/** Cuánto está corrido el panel de lado (lo que puso el dedo) */
function shiftOf(panel: HTMLElement): number {
  return Number(/translate3d\((-?[\d.]+)px/.exec(panel.style.transform)?.[1] ?? 0)
}

/** Para reconocer la misma animación en la sección y en su copia */
function animationKey(animation: Animation, at: Map<Element, number>): string | null {
  const name = (animation as Partial<CSSAnimation>).animationName
  const effect = animation.effect
  if (!name || !(effect instanceof KeyframeEffect) || !effect.target) return null
  const index = at.get(effect.target)
  return index === undefined ? null : `${index}${effect.pseudoElement ?? ''} ${name}`
}

/** El primero de adentro que se ve (los paneles de las otras secciones están ocultos) */
function firstShown(root: HTMLElement): Element {
  for (const child of root.children) if (child.getClientRects().length > 0) return child
  return root
}

/**
 * Una copia quieta de la sección que sale, encima y en el mismo lugar: sigue de
 * largo mientras la de verdad ya se arma con la sección nueva. Sin ids ni
 * nombres que choquen con los de la de verdad (los de un dibujo se quedan: el
 * dibujo los usa), sin que se pueda tocar ni leer, con lo que estaba deslizado
 * de lado por dentro donde estaba y sus animaciones (el punto que late) quietas
 * donde iban.
 */
function dropGhost(panel: HTMLElement, shift: number, parent: HTMLElement): HTMLElement {
  const box = panel.getBoundingClientRect()
  const anchor = firstShown(panel)
  const anchorBox = anchor.getBoundingClientRect()
  const ghost = panel.cloneNode(true) as HTMLElement
  const originals = [panel, ...panel.querySelectorAll('*')]
  const copies = [ghost, ...ghost.querySelectorAll('*')]
  const at = new Map(originals.map((el, i) => [el, i]))
  const times = new Map<string, CSSNumberish | null>()
  for (const animation of panel.getAnimations?.({ subtree: true }) ?? []) {
    const key = animationKey(animation, at)
    if (key) times.set(key, animation.currentTime)
  }
  const scrolled = originals.flatMap((el, i) => (el.scrollLeft || el.scrollTop ? [{ i, left: el.scrollLeft, top: el.scrollTop }] : []))
  for (const el of copies) {
    if (!(el instanceof SVGElement)) el.removeAttribute('id')
    el.removeAttribute('name')
    el.removeAttribute('data-guide')
  }
  ghost.setAttribute('aria-hidden', 'true')
  ghost.inert = true
  ghost.classList.add('swipe-ghost')
  Object.assign(ghost.style, {
    position: 'fixed',
    top: `${box.top}px`,
    left: `${box.left - shift}px`,
    width: `${box.width}px`,
    boxSizing: 'border-box',
    margin: '0',
    zIndex: '0',
    pointerEvents: 'none',
    opacity: '',
    transform: `translate3d(${shift}px, 0, 0)`,
    willChange: 'transform',
  })
  parent.append(ghost)
  // Justo encima de la de verdad, aunque el margen del primero de adentro quede
  // ahora dentro de la copia o algo de más arriba cambie lo que es «fijo»
  const placed = copies[at.get(anchor) ?? 0].getBoundingClientRect()
  ghost.style.left = `${box.left - shift + anchorBox.left - placed.left}px`
  ghost.style.top = `${box.top + anchorBox.top - placed.top}px`
  for (const { i, left, top } of scrolled) {
    copies[i].scrollLeft = left
    copies[i].scrollTop = top
  }
  const copyAt = new Map(copies.map((el, i) => [el, i]))
  for (const animation of ghost.getAnimations?.({ subtree: true }) ?? []) {
    const key = animationKey(animation, copyAt)
    if (!key) continue
    const time = times.get(key)
    if (time === undefined || time === null) {
      // En la de verdad ya había terminado
      try {
        animation.finish()
      } catch {
        // Una que no termina nunca: se queda donde empieza
      }
    } else {
      animation.currentTime = time
    }
    animation.pause()
  }
  return ghost
}

/**
 * Cómo termina de pasar al soltar: arranca con la velocidad que traía el dedo
 * (la curva empieza con esa pendiente) y frena al llegar. Más rápido el dedo,
 * más corto; si ya no se movía, arranca suave.
 */
function settleCurve(distance: number, speed: number): { duration: number; easing: string } {
  const duration = Math.round(Math.min(SETTLE_MAX_MS, Math.max(SETTLE_MIN_MS, speed > 0 ? (2 * distance) / speed : SETTLE_MAX_MS)))
  const slope = distance > 0 ? (speed * duration) / distance : 0
  const y1 = Math.min(1, Math.max(0.1, 0.25 * slope))
  return { duration, easing: `cubic-bezier(0.25, ${y1.toFixed(3)}, 0.2, 1)` }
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

    /** Vuelve a su lugar; speed: lo que traía el dedo hacia allá */
    const springBack = (speed = 0) => {
      const panel = panelRef.current
      if (!panel) return
      const shift = shiftOf(panel)
      if (!shift) {
        settle(panel)
        return
      }
      const { duration, easing } = speed > 0 ? settleCurve(Math.abs(shift), speed) : { duration: BACK_MS, easing: 'cubic-bezier(0.2, 0, 0, 1)' }
      const animation = play(panel, [{ transform: `translate3d(${shift}px, 0, 0)` }, { transform: 'translate3d(0, 0, 0)' }], duration, easing)
      panel.style.transform = ''
      animation.onfinish = () => {
        if (running.get(panel) === animation) settle(panel)
      }
    }

    /** La copia de la sección que sale, mientras se va */
    let ghost: HTMLElement | null = null

    /**
     * step 1: a la siguiente (sale por la izquierda y entra por la derecha).
     * speed: lo que traía el dedo hacia allá, para seguir igual de rápido.
     */
    const commit = (next: T, step: number, speed: number) => {
      const panel = panelRef.current
      if (!panel || reducedMotion()) {
        if (panel) settle(panel)
        latest.current.onChange(next)
        showBar()
        return
      }
      busy = true
      const shift = shiftOf(panel)
      running.get(panel)?.cancel()
      running.delete(panel)
      // Hasta salir de la pantalla del todo; la nueva viene a la misma distancia
      const box = panel.getBoundingClientRect()
      const travel = Math.max(globalThis.innerWidth, box.right - shift)
      const { duration, easing } = settleCurve(travel - Math.abs(shift), speed)
      // La que sale sigue de largo desde donde la soltó el dedo (una copia quieta)
      const leaving = dropGhost(panel, shift, area)
      ghost = leaving
      panel.style.opacity = '0'
      const leave = leaving.animate([
        { transform: `translate3d(${shift}px, 0, 0)` },
        { transform: `translate3d(${-step * travel}px, 0, 0)` },
      ], { duration, easing, fill: 'forwards' })
      // Arranca en el último cuadro en que la movía el dedo: sigue sin pararse
      const now = document.timeline.currentTime
      if (now !== null) leave.startTime = now
      const swap = () => {
        if (ghost !== leaving) return
        flushSync(() => latest.current.onChange(next))
        showBar()
        panel.style.transform = ''
        panel.style.opacity = ''
        const enter = play(panel, [
          { transform: `translate3d(${shift + step * travel}px, 0, 0)` },
          { transform: 'translate3d(0, 0, 0)' },
        ], duration, easing)
        // Pegada a la que sale: el mismo reloj, así van juntas
        if (leave.startTime !== null) enter.startTime = leave.startTime
        // Si la página subió para mostrar la barra de secciones, la copia pasa por debajo de ella
        const cut = panel.getBoundingClientRect().top - leaving.getBoundingClientRect().top
        if (cut > 0.5) leaving.style.clipPath = `inset(${cut}px 0 0 0)`
        const done = () => {
          if (ghost === leaving) ghost = null
          leaving.remove()
          if (running.get(panel) === enter) settle(panel)
          busy = false
        }
        enter.onfinish = done
        enter.oncancel = done
      }
      // Con la copia ya moviéndose en pantalla se arma la sección nueva: eso toma
      // un momento, y la copia no se detiene mientras tanto
      const later = () => setTimeout(swap, 0)
      if (leave.startTime === null) leave.ready.catch(() => undefined).then(later)
      else requestAnimationFrame(later)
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
      // La velocidad hacia donde iba el dedo (negativa si al final volvía)
      const toward = Math.sign(velocity) === Math.sign(offset) ? Math.abs(velocity) : -Math.abs(velocity)
      const far = Math.abs(offset) >= Math.max(COMMIT_MIN_PX, width * COMMIT_SHARE)
      const flick = Math.abs(offset) >= FLICK_MIN_PX && toward >= FLICK_PX_PER_MS
      // Un movimiento rápido de vuelta la deja donde estaba, aunque haya llegado lejos
      const flickBack = toward <= -FLICK_PX_PER_MS
      if (next !== null && !flickBack && (far || flick)) commit(next, offset < 0 ? 1 : -1, Math.max(0, toward))
      else springBack(Math.max(0, -toward))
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
      ghost?.remove()
      ghost = null
      if (startPanel) settle(startPanel)
    }
  }, [area])

  return { areaRef: setArea, panelRef }
}
