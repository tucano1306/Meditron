// La explosión de propina de un cliente que repites: billetes, monedas, signos
// de $, estrellas y papelitos que salen disparados desde un punto de la
// pantalla en dos tandas (la segunda un poco después, más cerca), con un
// destello, tres ondas, una lluvia lenta que cae y el monto que sube flotando y
// se queda un rato. Dura unos 4 segundos. Va en una capa fija encima de todo (la
// tarjeta no la recorta) que sigue a la marca si bajas o subes mientras explota,
// y se borra sola. Con «reducir movimiento» en el teléfono no sale. Estilos:
// .tip-boom en globals.css.

type Piece = 'bill' | 'coin' | 'dollar' | 'star' | 'confetti'

/** Una vuelta de lo que sale: la mezcla se repite alrededor del punto */
const MIX: readonly Piece[] = ['bill', 'coin', 'dollar', 'confetti', 'star', 'coin', 'confetti', 'dollar', 'bill', 'confetti', 'star', 'coin']
const CONFETTI = ['#4f46e5', '#ec4899', '#06b6d4', '#10b981', '#f59e0b', '#f43f5e']

/** Las tandas: cuántas piezas, a qué distancia, cuánto vuelan y cuándo salen (s) */
interface Wave {
  readonly pieces: number
  readonly distance: readonly [number, number]
  readonly duration: readonly [number, number]
  readonly delay: readonly [number, number]
  readonly fall: readonly [number, number]
}
const WAVES: readonly Wave[] = [
  // La grande
  { pieces: 40, distance: [80, 200], duration: [1.9, 2.7], delay: [0, 0.15], fall: [40, 110] },
  // La segunda, más cerca
  { pieces: 26, distance: [50, 150], duration: [1.7, 2.4], delay: [0.55, 0.75], fall: [30, 90] },
  // La lluvia que cae despacio
  { pieces: 14, distance: [60, 170], duration: [2.6, 3.3], delay: [0.3, 0.9], fall: [140, 230] },
]
/** Lo que dura la explosión más larga (con el monto), para borrarla después */
const LIFETIME_MS = 4400

export function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true
}

const between = (min: number, max: number) => min + Math.random() * (max - min)

function piece(kind: Piece, index: number, count: number, wave: Wave): HTMLSpanElement {
  const el = document.createElement('span')
  el.className = `tip-boom-piece tip-boom-${kind}`
  // Alrededor del punto, un poco hacia arriba, y después caen
  const angle = (index / count) * Math.PI * 2 + between(-0.25, 0.25)
  const distance = between(wave.distance[0], wave.distance[1])
  el.style.setProperty('--dx', `${Math.round(Math.cos(angle) * distance)}px`)
  el.style.setProperty('--dy', `${Math.round(Math.sin(angle) * distance * 0.85 - 24)}px`)
  el.style.setProperty('--rot', `${Math.round(between(-720, 720))}deg`)
  el.style.setProperty('--fall', `${Math.round(between(wave.fall[0], wave.fall[1]))}px`)
  el.style.setProperty('--dur', `${between(wave.duration[0], wave.duration[1]).toFixed(2)}s`)
  el.style.setProperty('--delay', `${between(wave.delay[0], wave.delay[1]).toFixed(2)}s`)
  if (kind === 'dollar' || kind === 'bill') el.textContent = '$'
  if (kind === 'star') el.textContent = '★'
  if (kind === 'dollar') el.style.setProperty('--size', `${Math.round(between(17, 26))}px`)
  if (kind === 'star') el.style.setProperty('--size', `${Math.round(between(14, 22))}px`)
  if (kind === 'coin') el.style.setProperty('--size', `${Math.round(between(11, 17))}px`)
  if (kind === 'confetti') el.style.setProperty('--color', CONFETTI[index % CONFETTI.length])
  return el
}

/**
 * Explota desde el centro de `anchor`. `label` sube flotando en medio (el total
 * de propinas: "+$35.00"). No hace nada si `anchor` no se ve.
 */
export function explodeTip(anchor: Element, label?: string): void {
  if (typeof document === 'undefined' || prefersReducedMotion()) return
  const rect = anchor.getBoundingClientRect()
  if (rect.width === 0 && rect.height === 0) return
  const layer = document.createElement('div')
  layer.className = 'tip-boom notranslate'
  layer.setAttribute('aria-hidden', 'true')
  layer.setAttribute('translate', 'no')
  layer.dataset.tipBoom = ''
  const place = (box: DOMRect) => {
    layer.style.left = `${box.left + box.width / 2}px`
    layer.style.top = `${box.top + box.height / 2}px`
  }
  place(rect)
  for (const name of ['tip-boom-flash', 'tip-boom-ring', 'tip-boom-ring tip-boom-ring-2', 'tip-boom-ring tip-boom-ring-3']) {
    const el = document.createElement('span')
    el.className = name
    layer.appendChild(el)
  }
  WAVES.forEach((wave, w) => {
    for (let i = 0; i < wave.pieces; i++) layer.appendChild(piece(MIX[(i + w * 5) % MIX.length], i, wave.pieces, wave))
  })
  if (label) {
    const el = document.createElement('span')
    el.className = 'tip-boom-label'
    el.textContent = label
    layer.appendChild(el)
  }
  document.body.appendChild(layer)
  // Si bajas o subes (la página o una hoja), la explosión se va con su marca
  let frame = 0
  const follow = () => {
    if (frame) return
    frame = window.requestAnimationFrame(() => {
      frame = 0
      if (!anchor.isConnected) return
      const box = anchor.getBoundingClientRect()
      if (box.width > 0 || box.height > 0) place(box)
    })
  }
  document.addEventListener('scroll', follow, { capture: true, passive: true })
  window.setTimeout(() => {
    document.removeEventListener('scroll', follow, { capture: true })
    window.cancelAnimationFrame(frame)
    layer.remove()
  }, LIFETIME_MS)
}

/** La marca rebota y brilla unos segundos (otra vez si ya lo había hecho) */
export function popBadge(el: HTMLElement): void {
  if (prefersReducedMotion()) return
  el.classList.remove('tip-badge-pop')
  void el.offsetWidth
  el.classList.add('tip-badge-pop')
}
