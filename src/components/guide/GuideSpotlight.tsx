'use client'

import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import { Pointer, X } from 'lucide-react'
import type { GuideRoute } from '@/lib/guide'

// Señala dónde tocar: oscurece la pantalla menos lo señalado, lo rodea con un
// círculo que late, una manito lo toca y un globito dice qué hacer. No bloquea
// nada: se puede tocar cualquier cosa. Si el paso tiene varios elementos
// (p. ej. la pestaña y luego el botón), señala el más adelantado que ya esté a
// la vista. Termina al tocar el último, al cerrarlo, o si no encuentra qué señalar.

/** Sin nada que señalar este tiempo (otra pantalla) y sin hoja abierta, se rinde */
const GIVE_UP_MS = 12_000
/** Después de tocar un elemento (o de cerrarse la hoja que abrió), cuánto espera a que aparezca el siguiente */
const NEXT_TARGET_MS = 2_500
/** Un toque: de apretar a soltar */
const PRESS_MS = 1_500
/** Tiempo en que la pantalla puede seguir acomodándose después de llegar */
const SETTLE_MS = 4_000
/** Entre un desplazamiento y otro (el suave tarda un poco) */
const RESCROLL_MS = 700
const PAD = 6
const BUBBLE_GAP = 50

interface Box {
  top: number
  left: number
  width: number
  height: number
}

interface Shown {
  index: number
  box: Box
  viewport: { width: number; height: number }
}

/** El primer elemento con ese `data-guide` que se ve en pantalla */
function findTarget(id: string): HTMLElement | null {
  for (const el of document.querySelectorAll<HTMLElement>(`[data-guide="${id}"]`)) {
    const rect = el.getBoundingClientRect()
    if (rect.width > 0 && rect.height > 0) return el
  }
  return null
}

/** Hojas y pantallas encima (la cámara, el visor de fotos) */
const OPEN_SHEETS = 'dialog[open], [role="dialog"]'

/** Las hojas abiertas que no lo contienen: lo tapan hasta que se cierren */
function sheetsCovering(el: HTMLElement): Element[] {
  return [...document.querySelectorAll(OPEN_SHEETS)].filter(sheet => !sheet.contains(el))
}

const CLOSE_SHEET_TEXT = 'Cierra esta ventana para seguir con tu misión.'

function sameBox(a: Box, b: Box): boolean {
  return Math.abs(a.top - b.top) < 0.5 && Math.abs(a.left - b.left) < 0.5
    && Math.abs(a.width - b.width) < 0.5 && Math.abs(a.height - b.height) < 0.5
}

interface GuideSpotlightProps {
  readonly route: GuideRoute
  readonly onDone: () => void
}

export function GuideSpotlight({ route, onDone }: GuideSpotlightProps) {
  const [shown, setShown] = useState<Shown | null>(null)
  // Lo que sigue quedó detrás de una hoja que ya estaba abierta al empezar
  const [blocked, setBlocked] = useState(false)
  const doneRef = useRef(onDone)
  useEffect(() => {
    doneRef.current = onDone
  })

  useEffect(() => {
    const last = route.targets.length - 1
    let frame = 0
    let lastSeen = Date.now()
    let clicked: { index: number; at: number } | null = null
    let pressed: { index: number; at: number } | null = null
    let scrolledTo = -1
    let settleUntil = 0
    let lastScroll = 0
    let current: { index: number; el: HTMLElement } | null = null
    let previous: Shown | null = null
    let wasBlocked = false
    let finished = false
    // Las hojas abiertas al empezar (p. ej. donde se acaba de guardar algo) no
    // son parte de la misión: se pide cerrarlas. Las que abre después, se esperan.
    const startSheets = new Set(document.querySelectorAll(OPEN_SHEETS))

    const markBlocked = (next: boolean) => {
      if (next === wasBlocked) return
      wasBlocked = next
      setBlocked(next)
    }

    const finish = () => {
      if (finished) return
      finished = true
      doneRef.current()
    }

    const onCurrent = (event: Event): number | null =>
      current && event.target instanceof Node && current.el.contains(event.target) ? current.index : null

    // Algunas pestañas cambian al apretar y la pantalla se mueve antes de
    // soltar: cuenta lo que se apretó, aunque el dedo se suelte en otra parte
    const onPress = (event: PointerEvent) => {
      const index = onCurrent(event)
      pressed = index === null ? null : { index, at: Date.now() }
    }

    // En captura: se entera aunque el botón detenga el evento
    const onClick = (event: MouseEvent) => {
      const index = onCurrent(event) ?? (pressed && Date.now() - pressed.at < PRESS_MS ? pressed.index : null)
      pressed = null
      if (index === null) return
      if (index === last) finish()
      else clicked = { index, at: Date.now() }
    }

    const show = (next: Shown | null) => {
      if (next === null ? previous === null : previous !== null && previous.index === next.index && sameBox(previous.box, next.box)
        && previous.viewport.width === next.viewport.width && previous.viewport.height === next.viewport.height) return
      previous = next
      setShown(next)
    }

    const tick = () => {
      if (finished) return
      frame = requestAnimationFrame(tick)
      const now = Date.now()

      let found: { index: number; el: HTMLElement } | null = null
      for (let i = last; i >= 0 && !found; i--) {
        const el = findTarget(route.targets[i].id)
        if (el) found = { index: i, el }
      }
      // Con una hoja abierta (p. ej. llenando el trabajo) se espera sin apuro
      const sheetOpen = document.querySelector(OPEN_SHEETS) !== null
      // Ya tocó este paso: se espera el siguiente un momento
      if (clicked && found && found.index <= clicked.index) {
        if (sheetOpen) clicked.at = now
        else if (now - clicked.at > NEXT_TARGET_MS) return finish()
        found = null
      }
      let blockedNow = false
      if (found) {
        const covering = sheetsCovering(found.el)
        if (covering.length > 0) {
          blockedNow = covering.some(sheet => startSheets.has(sheet))
          found = null
        }
      }
      markBlocked(blockedNow)

      current = found
      if (!found) {
        show(null)
        if (sheetOpen) lastSeen = now
        else if (now - lastSeen > GIVE_UP_MS) finish()
        return
      }
      lastSeen = now
      const rect = found.el.getBoundingClientRect()
      // Se lleva a la vista al aparecer y, mientras la pantalla termina de
      // cargar (lo de arriba crece y lo empuja), otra vez si quedó fuera
      if (scrolledTo !== found.index) {
        scrolledTo = found.index
        settleUntil = now + SETTLE_MS
        lastScroll = 0
      }
      const outside = rect.top < 0 || rect.bottom > window.innerHeight
      if ((lastScroll === 0 || (outside && now < settleUntil)) && now - lastScroll > RESCROLL_MS) {
        lastScroll = now
        found.el.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'center' })
      }
      show({
        index: found.index,
        box: { top: rect.top, left: rect.left, width: rect.width, height: rect.height },
        viewport: { width: window.innerWidth, height: window.innerHeight },
      })
    }

    document.addEventListener('pointerdown', onPress, true)
    document.addEventListener('click', onClick, true)
    frame = requestAnimationFrame(tick)
    return () => {
      finished = true
      cancelAnimationFrame(frame)
      document.removeEventListener('pointerdown', onPress, true)
      document.removeEventListener('click', onClick, true)
    }
  }, [route])

  if (!shown) {
    if (!blocked) return null
    return createPortal(
      <div className="pointer-events-none fixed inset-x-0 top-0 z-[10020] flex justify-center p-3">
        <GuideBubble text={CLOSE_SHEET_TEXT} onClose={onDone} className="w-full max-w-[300px]" />
      </div>,
      document.body,
    )
  }
  const { box, viewport } = shown
  const target = route.targets[shown.index]
  const hole = { top: box.top - PAD, left: box.left - PAD, width: box.width + PAD * 2, height: box.height + PAD * 2 }
  // El globito va debajo si cabe; si no, encima
  const below = box.top + box.height + BUBBLE_GAP + 110 < viewport.height
  const width = Math.min(300, viewport.width - 24)
  const left = Math.min(Math.max(box.left + box.width / 2 - width / 2, 12), viewport.width - 12 - width)
  const centerX = box.left + box.width / 2

  return createPortal(
    // Encima de las hojas (lo señalado puede estar dentro de una) y debajo de los festejos de la guía
    <div className="pointer-events-none fixed inset-0 z-[10020]">
      <div className="absolute rounded-2xl" style={{ ...hole, boxShadow: '0 0 0 200vmax rgb(17 12 46 / 0.5)' }} />
      <div className="absolute rounded-2xl ring-2 ring-white" style={hole} />
      <div className="absolute rounded-2xl ring-[3px] ring-white animate-guide-ring" style={hole} />
      <div
        className="absolute"
        style={below
          ? { left: centerX - 12, top: box.top + box.height + 2 }
          : { left: centerX - 12, top: box.top - 40, transform: 'rotate(180deg)' }}
      >
        <Pointer className="h-9 w-9 fill-white text-ink drop-shadow-lg animate-guide-tap" strokeWidth={1.75} />
      </div>
      <GuideBubble
        key={shown.index}
        text={target.text}
        onClose={onDone}
        className="absolute"
        style={below
          ? { left, width, top: box.top + box.height + BUBBLE_GAP }
          : { left, width, bottom: viewport.height - box.top + BUBBLE_GAP }}
      />
    </div>,
    document.body,
  )
}

interface GuideBubbleProps {
  readonly text: string
  readonly onClose: () => void
  readonly className?: string
  readonly style?: CSSProperties
}

/** El globito con lo que hay que hacer; la X cierra la guía */
function GuideBubble({ text, onClose, className = '', style }: GuideBubbleProps) {
  return (
    <div
      role="status"
      className={`pointer-events-auto flex items-start gap-2 rounded-2xl bg-white py-3 pl-4 pr-2 shadow-2xl animate-guide-pop ${className}`}
      style={style}
    >
      <span className="min-w-0 flex-1 text-[14px] font-semibold leading-snug text-ink">{text}</span>
      <button
        type="button"
        onClick={onClose}
        aria-label="Cerrar la guía"
        className="flex-shrink-0 rounded-lg p-1 text-ink-3 transition-colors hover:bg-ink/[0.06] hover:text-ink touch-manipulation"
      >
        <X className="h-4 w-4" />
      </button>
    </div>
  )
}
