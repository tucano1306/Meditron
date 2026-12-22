// La foto de la persona a quien va el correo de revisión ("Hello, Jason,"): es
// opcional, la recorta el teléfono en un círculo y llega aquí como data URL.
// En el correo va adjunta dentro del mensaje (cid), que Gmail y Outlook
// muestran sin pedir permiso; una data: URI Gmail la bloquea. Sin Prisma: se
// usa en el servidor y en el teléfono.

/** Lado de la foto que arma el teléfono: 4 veces lo que se ve, para que salga nítida */
export const RECIPIENT_PHOTO_SIDE = 288
/** Lo que se ve en el correo, en px */
export const RECIPIENT_PHOTO_SHOWN = 72
/** Lo más que puede pesar (la recortada pesa unos 30 KB) */
export const MAX_RECIPIENT_PHOTO_BYTES = 400 * 1024

export const RECIPIENT_PHOTO_ERROR = 'No se pudo usar la foto de quien recibe el correo. Elige otra o envíalo sin foto.'

export interface RecipientPhoto {
  id: string
  mimeType: 'image/jpeg' | 'image/png'
  data: Buffer
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]

/** Qué es de verdad, por sus primeros bytes (no por lo que dice la data URL) */
function sniff(data: Buffer): RecipientPhoto['mimeType'] | null {
  if (data.length > 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return 'image/jpeg'
  if (data.length > PNG_SIGNATURE.length && PNG_SIGNATURE.every((byte, i) => data[i] === byte)) return 'image/png'
  return null
}

/**
 * `recipientPhoto` del correo: "data:image/jpeg;base64,…". undefined: va sin
 * foto; null: no es una foto que se pueda poner.
 */
export function parseRecipientPhoto(value: unknown): RecipientPhoto | undefined | null {
  if (value === undefined || value === null || value === '') return undefined
  if (typeof value !== 'string' || value.length > Math.ceil(MAX_RECIPIENT_PHOTO_BYTES * 4 / 3) + 64) return null
  const match = /^data:image\/(?:jpeg|jpg|png);base64,([A-Za-z0-9+/]+={0,2})$/.exec(value)
  if (!match) return null
  const data = Buffer.from(match[1], 'base64')
  const mimeType = sniff(data)
  if (!mimeType || data.length > MAX_RECIPIENT_PHOTO_BYTES) return null
  return { id: 'photo', mimeType, data }
}

// ── El saludo ────────────────────────────────────────────────────────────────

/** El saludo va solo en su línea y es corto ("Hello, Jason,") */
const MAX_GREETING = 80
const GREETING = /^(?:hello|hi|hey|dear|good\s+(?:morning|afternoon|evening)|hola|buen[oa]s?\s+(?:d[ií]as|tardes|noches))\b[\s,]*/i

/**
 * El primer párrafo del mensaje, si es el saludo ("Hello, Jason,"), y lo demás.
 * Con foto, el saludo va a su lado.
 */
export function splitGreeting(opening: string): { greeting: string | null; rest: string } {
  const [first = '', ...others] = opening.split(/\n\s*\n/)
  const line = first.trim()
  if (!line || line.includes('\n') || line.length > MAX_GREETING || !GREETING.test(line)) return { greeting: null, rest: opening }
  return { greeting: line, rest: others.join('\n\n').trim() }
}

/** "Hello, Jason," → "Jason"; sin nombre en el saludo, null */
export function greetingName(opening: string): string | null {
  const { greeting } = splitGreeting(opening)
  if (!greeting) return null
  const name = greeting.replace(GREETING, '').replace(/[\s,.!:;]+$/, '').trim()
  // Un nombre (o nombre y apellido), no una frase
  return name && name.length <= 40 && name.split(/\s+/).length <= 3 && /^[\p{L}][\p{L}'’.\s-]*$/u.test(name) ? name : null
}
