// La explosión de propina de un cliente que repites: billetes, monedas, signos
// de $, estrellas y papelitos que salen disparados desde un punto de la
// pantalla, con un destello, dos ondas y el total que sube flotando. Va en una
// capa fija encima de todo (la tarjeta no la recorta) y se borra sola. Con
// «reducir movimiento» en el teléfono no sale. Estilos: .tip-boom en globals.css.

type Piece = 'bill' | 'coin' | 'dollar' | 'star' | 'confetti'

/** Una vuelta de lo que sale: la mezcla se repite alrededor del punto */
const MIX: readonly Piece[] = ['bill', 'coin', 'dollar', 'confetti', 'star', 'coin', 'confetti', 'dollar', 'bill', 'confetti', 'star', 'coin']
const CONFETTI = ['#4f46e5', '#ec4899', '#06b6d4', '#10b981', '#f59e0b', '#f43f5e']
const PIECES = 36
/** Lo que dura la explosión más larga (con el total), para borrarla después */
const LIFETIME_MS = 2000

export function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true
}

const between = (min: number, max: number) => min + Math.random() * (max - min)

function piece(kind: Piece, index: number): HTMLSpanElement {
  const el = document.createElement('span')
  el.className = `tip-boom-piece tip-boom-${kind}`
  // Alrededor del punto, un poco hacia arriba, y después caen
  const angle = (index / PIECES) * Math.PI * 2 + between(-0.25, 0.25)
  const distance = between(70, 175)
  el.style.setProperty('--dx', `${Math.round(Math.cos(angle) * distance)}px`)
  el.style.setProperty('--dy', `${Math.round(Math.sin(angle) * distance * 0.85 - 24)}px`)
  el.style.setProperty('--rot', `${Math.round(between(-560, 560))}deg`)
  el.style.setProperty('--fall', `${Math.round(between(30, 80))}px`)
  el.style.setProperty('--dur', `${between(0.95, 1.45).toFixed(2)}s`)
  el.style.setProperty('--delay', `${between(0, 0.12).toFixed(2)}s`)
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
  layer.style.left = `${rect.left + rect.width / 2}px`
  layer.style.top = `${rect.top + rect.height / 2}px`
  for (const name of ['tip-boom-flash', 'tip-boom-ring', 'tip-boom-ring tip-boom-ring-2']) {
    const el = document.createElement('span')
    el.className = name
    layer.appendChild(el)
  }
  for (let i = 0; i < PIECES; i++) layer.appendChild(piece(MIX[i % MIX.length], i))
  if (label) {
    const el = document.createElement('span')
    el.className = 'tip-boom-label'
    el.textContent = label
    layer.appendChild(el)
  }
  document.body.appendChild(layer)
  window.setTimeout(() => layer.remove(), LIFETIME_MS)
}

/** La marca rebota (otra vez si ya había rebotado) */
export function popBadge(el: HTMLElement): void {
  if (prefersReducedMotion()) return
  el.classList.remove('tip-badge-pop')
  void el.offsetWidth
  el.classList.add('tip-badge-pop')
}
