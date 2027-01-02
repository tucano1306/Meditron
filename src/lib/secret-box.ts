// Cifra las llaves que dan Microsoft y Google para leer el correo del chofer,
// para que en la base no queden a la vista. AES-256-GCM con una clave que sale
// del secreto de la app (MAIL_TOKEN_KEY, o el de las sesiones: NEXTAUTH_SECRET
// o AUTH_SECRET). Si ese secreto cambia, las llaves guardadas ya no se leen y
// el chofer vuelve a conectar su correo. Solo servidor.

import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto'

const VERSION = 'v1'

function keyOf(): Buffer | null {
  const secret = process.env.MAIL_TOKEN_KEY || process.env.NEXTAUTH_SECRET || process.env.AUTH_SECRET
  if (!secret) return null
  return Buffer.from(hkdfSync('sha256', secret, 'meditron-mail-connection', 'mail-token-v1', 32))
}

/** ¿Hay con qué cifrar? (sin el secreto no se guarda ninguna llave) */
export function canSeal(): boolean {
  return keyOf() !== null
}

/** El texto cifrado: "v1.{iv}.{tag}.{cifrado}" */
export function sealSecret(plain: string): string {
  const key = keyOf()
  if (!key) throw new Error('Missing secret to encrypt mail tokens')
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
  return [VERSION, iv.toString('base64url'), cipher.getAuthTag().toString('base64url'), data.toString('base64url')].join('.')
}

/** El texto original, o null si no se puede leer (otro secreto, o dañado) */
export function openSecret(sealed: string | null | undefined): string | null {
  const key = keyOf()
  if (!key || !sealed) return null
  const [version, iv, tag, data] = sealed.split('.')
  if (version !== VERSION || !iv || !tag || data === undefined) return null
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'))
    decipher.setAuthTag(Buffer.from(tag, 'base64url'))
    return Buffer.concat([decipher.update(Buffer.from(data, 'base64url')), decipher.final()]).toString('utf8')
  } catch {
    return null
  }
}
