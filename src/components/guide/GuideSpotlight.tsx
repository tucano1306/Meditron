'use client'

import { useEffect, useRef, useState } from 'react'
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

/** Una hoja abierta que no lo contiene lo tapa: se espera a que se cierre */
function coveredByDialog(el: HTMLElement): boolean {
  for (const dialog of document.querySelectorAll(OPEN_SHEETS)) {
    if (!dialog.contains(el)) return true
  }
  return false
}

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
  const doneRef = useRef(onDone)
  useEffect(() => {
    doneRef.current = onDone
  })

  useEffect(() => {
    const last = route.targets.length - 1
    let frame = 0
    let lastSeen = Date.now()
    let clicked: { index: number; at: number } | null = null
    let scrolledTo = -1
    let settleUntil = 0
    let lastScroll = 0
    let current: { index: number; el: HTMLElement } | null = null
    let previous: Shown | null = null
    let finished = false

    const finish = () => {
      if (finished) return
      finished = true
      doneRef.current()
    }

    // En captura: se entera aunque el botón detenga el evento
    const onClick = (event: MouseEvent) => {
      if (!current || !(event.target instanceof Node) || !current.el.contains(event.target)) return
      if (current.index === last) finish()
      else clicked = { index: current.index, at: Date.now() }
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
      if (found && coveredByDialog(found.el)) found = null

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

    document.addEventListener('click', onClick, true)
    frame = requestAnimationFrame(tick)
    return () => {
      finished = true
      cancelAnimationFrame(frame)
      document.removeEventListener('click', onClick, true)
    }
  }, [route])

  if (!shown) return null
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
      <div
        key={shown.index}
        role="status"
        className="pointer-events-auto absolute flex items-start gap-2 rounded-2xl bg-white py-3 pl-4 pr-2 shadow-2xl animate-guide-pop"
        style={below
          ? { left, width, top: box.top + box.height + BUBBLE_GAP }
          : { left, width, bottom: viewport.height - box.top + BUBBLE_GAP }}
      >
        <span className="min-w-0 flex-1 text-[14px] font-semibold leading-snug text-ink">{target.text}</span>
        <button
          type="button"
          onClick={onDone}
          aria-label="Cerrar la guía"
          className="flex-shrink-0 rounded-lg p-1 text-ink-3 transition-colors hover:bg-ink/[0.06] hover:text-ink touch-manipulation"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
    </div>,
    document.body,
  )
}
