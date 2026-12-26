// El timbre del pantallazo de trabajos (src/components/dispatch/JobAlertScreen.tsx):
// se arma con Web Audio, sin archivos que bajar, y suena con el volumen de
// multimedia del teléfono. También vibra. Solo en el navegador.

export type RingStyle = 'ring' | 'chime'

/** Trabajo nuevo: un arpegio que sube (La mayor) y se repite, para oírlo aunque haya ruido */
const RING_NOTES = [880, 1108.73, 1318.51, 1760]
const RING_STEP = 0.12
const RING_EVERY_MS = 1700
/** Deja de sonar solo después de esto, aunque nadie lo cierre */
export const MAX_RING_MS = 45_000
/** Cancelado u otra hora: dos notas que bajan, dos veces */
const CHIME_NOTES = [1318.51, 987.77]
const CHIME_EVERY_MS = 1400
const RING_VIBRATION = [500, 200, 500]
const CHIME_VIBRATION = [300, 120, 300]

let context: AudioContext | null = null
let output: AudioNode | null = null
/** Timbres sonando: sin ninguno, el audio se apaga para no gastar batería */
let active = 0

function audioContext(): AudioContext | null {
  if (context) return context
  const Ctor = globalThis.AudioContext ?? (globalThis as typeof globalThis & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  if (!Ctor) return null
  try {
    context = new Ctor()
  } catch {
    return null
  }
  return context
}

/** La salida: un compresor para que suene fuerte sin romperse */
function outputOf(ctx: AudioContext): AudioNode {
  if (output) return output
  const compressor = ctx.createDynamicsCompressor()
  compressor.threshold.value = -14
  compressor.knee.value = 8
  compressor.ratio.value = 6
  compressor.attack.value = 0.002
  compressor.release.value = 0.2
  compressor.connect(ctx.destination)
  output = compressor
  return output
}

/** Una campanada: el tono, su octava y un poco de onda cuadrada para que se oiga en el parlante del teléfono */
function bell(ctx: AudioContext, at: number, frequency: number, length: number): void {
  const envelope = ctx.createGain()
  envelope.gain.setValueAtTime(0.0001, at)
  envelope.gain.exponentialRampToValueAtTime(0.8, at + 0.006)
  envelope.gain.exponentialRampToValueAtTime(0.0001, at + length)
  envelope.connect(outputOf(ctx))
  const partials: [OscillatorType, number, number][] = [['triangle', 1, 1], ['sine', 2, 0.35], ['square', 1, 0.07]]
  for (const [type, ratio, level] of partials) {
    const oscillator = ctx.createOscillator()
    oscillator.type = type
    oscillator.frequency.value = frequency * ratio
    const gain = ctx.createGain()
    gain.gain.value = level
    oscillator.connect(gain).connect(envelope)
    oscillator.start(at)
    oscillator.stop(at + length + 0.05)
  }
}

function vibrate(pattern: number | number[]): void {
  try {
    if ('vibrate' in navigator) navigator.vibrate(pattern)
  } catch { /* el teléfono no vibra */ }
}

/**
 * Si el timbre puede sonar ya: el teléfono lo deja si ya se tocó la app (o si
 * está instalada). resume() puede quedarse esperando un toque: no se espera más
 * de un momento.
 */
export async function alertSoundReady(): Promise<boolean> {
  const ctx = audioContext()
  if (!ctx) return false
  if (ctx.state !== 'running') {
    await Promise.race([ctx.resume().catch(() => undefined), new Promise(resolve => setTimeout(resolve, 400))])
  }
  return ctx.state === 'running'
}

/** Desde un toque en la pantalla: así el teléfono deja sonar el timbre */
export function unlockAlertSound(): void {
  const ctx = audioContext()
  if (ctx && ctx.state !== 'running') ctx.resume().catch(() => undefined)
}

/** Callado el último timbre (y su cola), el audio se suspende */
function sleepWhenQuiet(): void {
  setTimeout(() => {
    if (active === 0 && context?.state === 'running') context.suspend().catch(() => undefined)
  }, 1500)
}

/** Empieza a sonar y vibrar; devuelve cómo pararlo */
export function startRinging(style: RingStyle): () => void {
  const ctx = audioContext()
  let stopped = false
  active += 1
  const play = () => {
    if (stopped) return
    vibrate(style === 'ring' ? RING_VIBRATION : CHIME_VIBRATION)
    // Sin permiso para sonar todavía: no se amontonan notas para después
    if (!ctx || ctx.state !== 'running') return
    const at = ctx.currentTime + 0.03
    if (style === 'ring') {
      RING_NOTES.forEach((note, i) => bell(ctx, at + i * RING_STEP, note, i === RING_NOTES.length - 1 ? 0.75 : 0.3))
    } else {
      CHIME_NOTES.forEach((note, i) => bell(ctx, at + i * 0.2, note, 0.6))
    }
  }
  play()
  const repeat = setInterval(play, style === 'ring' ? RING_EVERY_MS : CHIME_EVERY_MS)
  const stop = () => {
    if (stopped) return
    stopped = true
    active -= 1
    clearInterval(repeat)
    clearTimeout(limit)
    vibrate(0)
    sleepWhenQuiet()
  }
  // El timbre se repite hasta 45 segundos; las dos notas, dos veces
  const limit = setTimeout(stop, style === 'ring' ? MAX_RING_MS : CHIME_EVERY_MS * 1.5)
  return stop
}
