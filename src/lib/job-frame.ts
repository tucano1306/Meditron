// Marco de «un trabajo por foto» del reporte de pago. En el reporte cada trabajo
// empieza con una línea negra que cruza la hoja (encima de su Conf#). La cámara
// busca esas líneas en cada cuadro para saber dónde está el trabajo y qué tan
// grande se ve, y dice qué falta: luz, acercarse, alejarse, mover el teléfono,
// enderezarlo o quedarse quieto. Al tomar la foto se recorta el trabajo entre su
// línea y la del siguiente: no entra nada de otro trabajo.
//
// Todo trabaja sobre una imagen gris pequeña (unos 640 px de ancho) y no sabe
// de la cámara ni de la pantalla: así se prueba con imágenes.

/**
 * Ancho entre alto del marco. Un trabajo del reporte mide unas 3.2 veces más
 * ancho que alto (medido en una hoja impresa); el marco deja aire abajo para
 * los que traen paradas y salen más altos.
 */
export const JOB_FRAME_RATIO = 2.6

export interface GrayImage {
  readonly data: Uint8Array | Uint8ClampedArray
  readonly width: number
  readonly height: number
}

export interface Box {
  readonly x: number
  readonly y: number
  readonly w: number
  readonly h: number
}

/** Una línea negra que cruza la hoja */
export interface SheetLine {
  /** Altura en el punto medio de la línea */
  readonly y: number
  readonly x0: number
  readonly x1: number
  /** Cuánto baja por cada pixel hacia la derecha */
  readonly slope: number
}

export function lineY(line: SheetLine, x: number): number {
  return line.y + line.slope * (x - (line.x0 + line.x1) / 2)
}

export type FrameAdvice =
  | 'dark' | 'empty' | 'far' | 'close' | 'up' | 'down' | 'left' | 'right' | 'tilted' | 'blurry' | 'ok'

export interface FrameCheck {
  readonly advice: FrameAdvice
  /** La línea de arriba del trabajo (null si no se encontró) */
  readonly top: SheetLine | null
  /** La línea del trabajo que sigue (null: es el último de la hoja o no se ve) */
  readonly bottom: SheetLine | null
  /** Sin línea abajo: hasta dónde llega lo escrito del trabajo */
  readonly end: number | null
  /** Luz del marco (0 a 255) */
  readonly brightness: number
  /** Qué tan borroso se ve lo escrito, en partes del ancho del trabajo (null: no se midió) */
  readonly blur: number | null
}

/** Para medir lo borroso: el ancho de los bordes de las letras a resolución real */
export interface FocusSample {
  /** De edgeWidthOf, en pixeles de la cámara */
  readonly edgeWidth: number | null
  /** Pixeles de la cámara por cada pixel de la imagen revisada */
  readonly scale: number
}

// ── Lo que se exige ──────────────────────────────────────────────────────────

/** Más oscuro que esto no se lee bien */
const MIN_BRIGHTNESS = 70
/** Lo más claro del marco tiene que ser papel, no sombra */
const MIN_PAPER = 105
/** Torcido más que esto: la lectura se confunde de renglón */
const MAX_TILT = (4 * Math.PI) / 180
/**
 * Lo más borroso que se acepta, en partes del ancho del trabajo: unos 2
 * pixeles de una hoja escaneada a 200 dpi (las letras del reporte se leen bien)
 */
const MAX_BLUR = 0.0013
/** Ancho del borde de una letra nítida en edgeWidthOf (por el suavizado de 3×3) */
const SHARP_EDGE = 2.9

// ── La imagen gris ───────────────────────────────────────────────────────────

/** De los pixeles RGBA de un canvas a gris */
export function grayOf(rgba: Uint8ClampedArray, width: number, height: number): GrayImage {
  const data = new Uint8Array(width * height)
  for (let i = 0, j = 0; i < data.length; i += 1, j += 4) {
    data[i] = (rgba[j] * 77 + rgba[j + 1] * 150 + rgba[j + 2] * 29) >> 8
  }
  return { data, width, height }
}

/**
 * Tinta: lo que es bastante más oscuro que lo que lo rodea (letras y líneas).
 * Una sombra o un fondo oscuro parejo no es tinta.
 */
function inkMask(img: GrayImage): Uint8Array {
  const { data, width, height } = img
  const radius = Math.max(4, Math.round(Math.min(width, height) / 24))
  const stride = width + 1
  const sums = new Float64Array(stride * (height + 1))
  for (let y = 0; y < height; y += 1) {
    let row = 0
    for (let x = 0; x < width; x += 1) {
      row += data[y * width + x]
      sums[(y + 1) * stride + x + 1] = sums[y * stride + x + 1] + row
    }
  }
  const mask = new Uint8Array(width * height)
  for (let y = 0; y < height; y += 1) {
    const top = Math.max(0, y - radius)
    const bottom = Math.min(height, y + radius + 1)
    for (let x = 0; x < width; x += 1) {
      const left = Math.max(0, x - radius)
      const right = Math.min(width, x + radius + 1)
      const area = (bottom - top) * (right - left)
      const sum = sums[bottom * stride + right] - sums[top * stride + right] - sums[bottom * stride + left] + sums[top * stride + left]
      const mean = sum / area
      const value = data[y * width + x]
      if (value < mean - Math.max(14, mean * 0.16)) mask[y * width + x] = 1
    }
  }
  return mask
}

// ── Las líneas negras de la hoja ─────────────────────────────────────────────

/** Franjas en que se parte la imagen a lo ancho para seguir cada línea */
const STRIPS = 40

interface Mark {
  readonly x: number
  readonly y: number
  used: boolean
}

function fitLine(marks: readonly Mark[], stripWidth: number): SheetLine {
  const n = marks.length
  const mx = marks.reduce((sum, m) => sum + m.x, 0) / n
  const my = marks.reduce((sum, m) => sum + m.y, 0) / n
  let num = 0
  let den = 0
  for (const m of marks) {
    num += (m.x - mx) * (m.y - my)
    den += (m.x - mx) ** 2
  }
  const slope = den > 0 ? num / den : 0
  const x0 = Math.min(...marks.map(m => m.x)) - stripWidth / 2
  const x1 = Math.max(...marks.map(m => m.x)) + stripWidth / 2
  return { y: my + slope * ((x0 + x1) / 2 - mx), x0, x1, slope }
}

/**
 * Las líneas negras largas y delgadas que cruzan la hoja (de arriba abajo).
 * En cada franja se buscan renglones casi todos de tinta y de pocos pixeles de
 * grueso; luego se unen las franjas que siguen la misma línea.
 */
export function findSheetLines(img: GrayImage, mask: Uint8Array = inkMask(img)): SheetLine[] {
  const { width, height } = img
  const stripWidth = Math.max(4, Math.floor(width / STRIPS))
  const strips = Math.floor(width / stripWidth)
  // Tinta de cada renglón en cada franja (un renglón junto con el de abajo: una
  // línea un poco torcida pasa de uno a otro dentro de la franja)
  const counts = new Uint16Array(strips * height)
  for (let y = 0; y < height; y += 1) {
    const row = y * width
    const next = y + 1 < height ? row + width : row
    for (let s = 0; s < strips; s += 1) {
      let count = 0
      for (let x = s * stripWidth, end = x + stripWidth; x < end; x += 1) count += mask[row + x] | mask[next + x]
      counts[s * height + y] = count
    }
  }
  const thick = Math.max(3, Math.round(height * 0.02))
  const full = stripWidth * 0.75
  // Gris promedio de un renglón dentro de una franja
  const rowMean = (s: number, y: number) => {
    let sum = 0
    for (let x = s * stripWidth, end = x + stripWidth; x < end; x += 1) sum += img.data[y * width + x]
    return sum / stripWidth
  }
  // Una línea impresa tiene papel arriba y abajo, y es mucho más oscura que él:
  // el borde de la hoja (papel de un lado) o lo que se trasluce de atrás, no
  const printed = (s: number, start: number, end: number) => {
    if (start < 3 || end + 2 >= height) return false
    let dark = 255
    for (let y = start; y < end; y += 1) dark = Math.min(dark, rowMean(s, y))
    const above = Math.max(rowMean(s, start - 3), rowMean(s, start - 2))
    const below = Math.max(rowMean(s, end + 1), rowMean(s, end + 2))
    const paper = Math.min(above, below)
    return paper - dark >= 25 && dark <= paper * 0.72 && Math.abs(above - below) <= Math.max(above, below) * 0.25
  }
  const marks: Mark[][] = []
  for (let s = 0; s < strips; s += 1) {
    const found: Mark[] = []
    let start = -1
    for (let y = 0; y <= height; y += 1) {
      const dark = y < height && counts[s * height + y] >= full
      if (dark && start < 0) start = y
      if (!dark && start >= 0) {
        // Más grueso que una línea: es un fondo o una sombra, no una línea
        if (y - start <= thick && printed(s, start, y)) found.push({ x: s * stripWidth + stripWidth / 2, y: (start + y - 1) / 2 + 0.5, used: false })
        start = -1
      }
    }
    marks.push(found)
  }

  const minMarks = Math.max(6, Math.round(strips * 0.25))
  const lines: SheetLine[] = []
  for (let s = 0; s < strips; s += 1) {
    for (const first of marks[s]) {
      if (first.used) continue
      const chain: Mark[] = [first]
      let slope = 0
      let gaps = 0
      for (let t = s + 1; t < strips && gaps <= 3; t += 1) {
        const last = chain[chain.length - 1]
        const dx = t * stripWidth + stripWidth / 2 - last.x
        const expected = last.y + slope * dx
        const tolerance = 1.5 + dx * 0.1
        let best: Mark | null = null
        for (const mark of marks[t]) {
          if (mark.used || Math.abs(mark.y - expected) > tolerance) continue
          if (!best || Math.abs(mark.y - expected) < Math.abs(best.y - expected)) best = mark
        }
        if (!best) {
          gaps += 1
          continue
        }
        chain.push(best)
        gaps = 0
        if (chain.length >= 3) slope = fitLine(chain, stripWidth).slope
      }
      if (chain.length < minMarks) continue
      // Sin los puntos que se salen de la línea (una letra pegada)
      const line = fitLine(chain, stripWidth)
      const clean = chain.filter(m => Math.abs(lineY(line, m.x) - m.y) <= 2)
      if (clean.length < minMarks) continue
      clean.forEach(m => { m.used = true })
      lines.push(fitLine(clean, stripWidth))
    }
  }
  return lines
}

// ── Cómo se ve el marco ──────────────────────────────────────────────────────

/** Ancho entre alto de un trabajo sin paradas (medido en un reporte impreso) */
const JOB_RATIO = 3.35

interface FrameStats {
  brightness: number
  /** Lo más claro del marco (papel) y lo más oscuro (tinta) */
  paper: number
  ink: number
}

function frameStats(img: GrayImage, frame: Box): FrameStats {
  const { data, width, height } = img
  const x0 = Math.max(0, Math.floor(frame.x))
  const x1 = Math.min(width, Math.ceil(frame.x + frame.w))
  const y0 = Math.max(0, Math.floor(frame.y))
  const y1 = Math.min(height, Math.ceil(frame.y + frame.h))
  const histogram = new Uint32Array(256)
  let total = 0
  let count = 0
  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      histogram[data[y * width + x]] += 1
      total += data[y * width + x]
      count += 1
    }
  }
  const percentile = (p: number) => {
    for (let v = 0, seen = 0; v < 256; v += 1) {
      seen += histogram[v]
      if (seen >= count * p) return v
    }
    return 255
  }
  if (count === 0) return { brightness: 0, paper: 0, ink: 0 }
  return { brightness: total / count, paper: percentile(0.95), ink: percentile(0.05) }
}

/**
 * Qué tan borroso se ve lo escrito, en un pedazo de la foto a su resolución
 * real (en la imagen chica no se nota). En cada borde de letra se compara cuánto
 * cambia la luz con qué tan de golpe cambia: el ancho del borde, en pixeles.
 * Nítido da unos 3; más es más borroso. El grano del papel no cuenta (se
 * suaviza antes y solo se miden bordes con contraste). null: no hay letras.
 */
export function edgeWidthOf(img: GrayImage): number | null {
  const { data, width, height } = img
  if (width < 20 || height < 20) return null
  // Suavizado 3×3: el ruido de la cámara no parece un borde nítido
  const soft = new Float32Array(width * height)
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      const i = y * width + x
      soft[i] = (data[i - width - 1] + data[i - width] + data[i - width + 1] + data[i - 1] + data[i] + data[i + 1] + data[i + width - 1] + data[i + width] + data[i + width + 1]) / 9
    }
  }
  const histogram = new Uint32Array(256)
  for (let i = 0; i < data.length; i += 1) histogram[data[i]] += 1
  const percentile = (p: number) => {
    for (let v = 0, seen = 0; v < 256; v += 1) {
      seen += histogram[v]
      if (seen >= data.length * p) return v
    }
    return 255
  }
  const contrast = percentile(0.95) - percentile(0.05)
  if (contrast < 40) return null
  const widths: number[] = []
  // A lo largo de renglones (bordes verticales) y de columnas (horizontales)
  const scan = (count: number, length: number, at: (line: number, k: number) => number) => {
    for (let line = 2; line < count - 2; line += 2) {
      for (let k = 8; k < length - 8; k += 1) {
        const g = Math.abs(at(line, k + 1) - at(line, k - 1))
        if (g < contrast * 0.12) continue
        if (g < Math.abs(at(line, k) - at(line, k - 2)) || g < Math.abs(at(line, k + 2) - at(line, k))) continue
        let lo = 255
        let hi = 0
        for (let j = k - 6; j <= k + 6; j += 1) {
          const value = at(line, j)
          if (value < lo) lo = value
          if (value > hi) hi = value
        }
        if (hi - lo < contrast * 0.35) continue
        widths.push((2 * (hi - lo)) / g)
      }
    }
  }
  scan(height, width, (y, x) => soft[y * width + x])
  scan(width, height, (x, y) => soft[y * width + x])
  if (widths.length < 30) return null
  widths.sort((p, q) => p - q)
  return widths[Math.floor(widths.length / 2)]
}

/**
 * Mira un cuadro de la cámara: dónde está el trabajo respecto al marco y qué
 * hay que hacer para que salga bien (o 'ok'). `focus`: lo de edgeWidthOf en el
 * centro del marco a resolución real (sin eso no se mide lo borroso).
 */
export function checkJobFrame(img: GrayImage, frame: Box, focus: FocusSample | null = null): FrameCheck {
  const stats = frameStats(img, frame)
  let blur: number | null = null
  const result = (advice: FrameAdvice, top: SheetLine | null = null, bottom: SheetLine | null = null, end: number | null = null): FrameCheck =>
    ({ advice, top, bottom, end, brightness: stats.brightness, blur })
  const mask = inkMask(img)
  const middle = frame.x + frame.w / 2
  const yOf = (line: SheetLine) => lineY(line, middle)
  const covers = (line: SheetLine) => (Math.min(line.x1, frame.x + frame.w) - Math.max(line.x0, frame.x)) / frame.w
  const lines = findSheetLines(img, mask).filter(line => covers(line) >= 0.3).sort((a, b) => yOf(a) - yOf(b))
  if (stats.brightness < MIN_BRIGHTNESS || stats.paper < MIN_PAPER) {
    // Oscuro y parejo, sin líneas: no es la hoja en la sombra, es la mesa
    const flat = (stats.paper - stats.ink) / Math.max(1, stats.paper) < 0.35
    return result(lines.length === 0 && flat ? 'empty' : 'dark')
  }
  const margin = frame.h * 0.07
  const frameBottom = frame.y + frame.h
  const inside = lines.filter(line => yOf(line) >= frame.y - margin && yOf(line) <= frameBottom + margin)
  if (inside.length === 0) {
    // Las líneas quedan fuera del marco: arriba y abajo, el trabajo no cabe;
    // más anchas que el marco, también (primero alejarse, luego acomodarlo)
    const above = lines.some(line => yOf(line) < frame.y)
    const below = lines.some(line => yOf(line) > frameBottom)
    const wide = lines.some(line => line.x1 - line.x0 > frame.w * 1.12)
    return result((above && below) || wide ? 'close' : above ? 'up' : below ? 'down' : 'empty')
  }

  const top = inside[0]
  const topY = yOf(top)
  const width = top.x1 - top.x0
  if (focus && focus.edgeWidth !== null) {
    const spread = Math.sqrt(Math.max(0, focus.edgeWidth ** 2 - SHARP_EDGE ** 2)) / 2.1
    blur = spread / (width * focus.scale)
  }
  const bottom = lines.find(line => yOf(line) > topY + frame.h * 0.25) ?? null
  const height = bottom ? blockHeight(top, bottom) : null
  if (width > frame.w * 1.12 || (height !== null && height > frame.h * 1.06)) return result('close', top, bottom)
  // Lejos: angosto (salvo que sea un trabajo alto que ya llena el marco)
  if (width < frame.w * 0.72 && !(height !== null && height >= frame.h * 0.6)) return result('far', top, bottom)
  if (Math.abs(Math.atan(top.slope)) > MAX_TILT) return result('tilted', top, bottom)
  if (topY > frame.y + frame.h * 0.33) {
    // El trabajo empieza abajo en el marco: arriba se ve el final del anterior.
    // Se lleva al que más se ve: el de arriba si la línea está en la mitad de abajo
    const above = lines.some(line => yOf(line) < topY - frame.h * 0.25)
    return result(above && topY > frame.y + frame.h / 2 ? 'up' : 'down', top, bottom)
  }
  let end: number | null = null
  if (bottom) {
    if (yOf(bottom) > frameBottom + margin) return result('down', top, bottom)
  } else {
    // El último trabajo de la hoja no tiene línea abajo: termina donde lo
    // escrito deja un espacio en blanco
    end = blockEnd(img, mask, top, frame, width / JOB_RATIO)
    if (end === null) return result(topY > frame.y + frame.h * 0.12 ? 'down' : 'close', top)
  }
  if (top.x0 < frame.x - frame.w * 0.06 && top.x1 < frame.x + frame.w * 0.97) return result('left', top, bottom, end)
  if (top.x1 > frame.x + frame.w * 1.06 && top.x0 > frame.x + frame.w * 0.03) return result('right', top, bottom, end)
  if (blur !== null && blur > MAX_BLUR) return result('blurry', top, bottom, end)
  return result('ok', top, bottom, end)
}

/** Alto del trabajo entre su línea y la siguiente (donde están más cerca) */
function blockHeight(top: SheetLine, bottom: SheetLine): number {
  const at = (x: number) => lineY(bottom, x) - lineY(top, x)
  return Math.min(at(Math.max(top.x0, bottom.x0)), at(Math.min(top.x1, bottom.x1)))
}

/**
 * Sin línea abajo: el renglón donde termina lo escrito (empieza un espacio en
 * blanco), o null si sigue hasta el borde del marco. Solo cuenta lo que está a
 * lo ancho de la línea: el borde de la hoja junto a la mesa no es tinta.
 */
function blockEnd(img: GrayImage, mask: Uint8Array, top: SheetLine, frame: Box, standard: number): number | null {
  const inset = (top.x1 - top.x0) * 0.02
  const x0 = Math.max(0, Math.round(top.x0 + inset))
  const x1 = Math.min(img.width, Math.round(top.x1 - inset))
  const gap = Math.max(4, Math.round(standard * 0.08))
  const last = Math.min(img.height, Math.floor(frame.y + frame.h))
  let blank = 0
  for (let y = Math.max(0, Math.round(lineY(top, (x0 + x1) / 2) + standard * 0.6)); y < last; y += 1) {
    let ink = 0
    for (let x = x0; x < x1; x += 1) ink += mask[y * img.width + x]
    blank = ink / Math.max(1, x1 - x0) < 0.006 ? blank + 1 : 0
    if (blank >= gap) return y - blank + 1
  }
  return null
}

/** Lo que se recorta de un cuadro: el trabajo derecho, entre su línea y la siguiente */
export interface JobCrop {
  /** Centro del recorte */
  readonly cx: number
  readonly cy: number
  readonly w: number
  readonly h: number
  /** Cuánto está girado el trabajo (radianes): el recorte lo endereza */
  readonly angle: number
}

/** El recorte del trabajo encontrado (en las medidas de la imagen revisada), o null */
export function jobCrop(check: FrameCheck, frame: Box): JobCrop | null {
  const { top, bottom, end } = check
  if (!top) return null
  const angle = Math.atan(top.slope)
  const cos = Math.cos(angle)
  const sin = Math.sin(angle)
  // Medidas a lo largo de la línea (u) y hacia abajo de ella (v), desde su centro
  const ox = (top.x0 + top.x1) / 2
  const oy = top.y
  const v = (x: number, y: number) => -sin * (x - ox) + cos * (y - oy)
  const halfLine = ((top.x1 - top.x0) / 2) / cos
  const half = halfLine * 1.03
  let depth: number
  if (bottom) {
    // Hasta la línea del siguiente, donde esté más cerca: nada de él entra
    const x0 = Math.max(top.x0, bottom.x0)
    const x1 = Math.min(top.x1, bottom.x1)
    depth = Math.min(v(x0, lineY(bottom, x0)), v(x1, lineY(bottom, x1))) - 1.5
  } else {
    const last = end ?? frame.y + frame.h
    depth = v(ox, last) + (end === null ? 0 : Math.max(4, halfLine * 0.035))
  }
  const above = Math.max(3, depth * 0.03)
  const mid = (depth - above) / 2
  return { cx: ox - sin * mid, cy: oy + cos * mid, w: half * 2, h: depth + above, angle }
}
