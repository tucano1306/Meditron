// Piezas comunes de los correos que salen de la app: colores, texto seguro,
// enlaces de rutas e imágenes adjuntas. Sin Prisma.

import { escapeHtml } from './report-format'
import { extensionOf } from './trip-photos'

export const INK = '#37352f'
export const MUTED = '#787774'
export const LINE = '#e9e9e7'
export const SOFT = '#f7f7f5'

/** Una imagen que va dentro del correo y adjunta */
export interface EmailPhoto {
  id: string
  mimeType: string
  data: Buffer
}

export interface EmailAttachment {
  filename: string
  content: Buffer
  contentType: string
  /** Para mostrarla dentro del correo: <img src="cid:..."> */
  cid: string
}

export function attachment(photo: EmailPhoto, name: string, cid: string): EmailAttachment {
  return { filename: `${name}.${extensionOf(photo.mimeType)}`, content: photo.data, contentType: photo.mimeType, cid }
}

/** Texto seguro respetando los saltos de línea */
export const htmlLines = (text: string): string => escapeHtml(text).replaceAll('\n', '<br>')

/**
 * Enlace a Google Maps con la ruta (A → paradas extra → B, o hasta volver a A
 * si es de ida y vuelta)
 */
export function mapsUrl(from: string, to: string, roundTrip: boolean, stops: readonly string[] = []): string {
  const waypoints = (roundTrip ? [...stops, to] : stops).join('|')
  const params = new URLSearchParams({ api: '1', origin: from, destination: roundTrip ? from : to, ...(waypoints ? { waypoints } : {}), travelmode: 'driving' })
  return `https://www.google.com/maps/dir/?${params.toString()}`
}

/** La franja de arriba: de un color, o a rayas si trae varios */
function topStripe(colors: readonly string[]): string {
  if (colors.length === 1) return `<tr><td style="height:6px;background:${escapeHtml(colors[0])};"></td></tr>`
  const cells = Array.from({ length: Math.ceil(24 / colors.length) }, () => colors).flat()
  return `<tr><td style="padding:0;"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="table-layout:fixed;border-collapse:collapse;"><tr>${cells.map(color =>
    `<td style="height:6px;line-height:6px;font-size:0;background:${escapeHtml(color)};">&nbsp;</td>`).join('')}</tr></table></td></tr>`
}

/** El documento entero: la tarjeta blanca con la franja de la compañía (o la de las fiestas) y sus filas */
export function emailDocument({ lang, subject, stripe, rows }: { lang: 'es' | 'en'; subject: string; stripe: readonly string[]; rows: string }): string {
  return `<!doctype html>
<html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(subject)}</title></head><body style="margin:0;padding:0;background:${SOFT};font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;color:${INK};">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:${SOFT};padding:24px 12px;"><tr><td align="center">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:600px;background:#ffffff;border-radius:12px;overflow:hidden;border:1px solid ${LINE};">
  ${topStripe(stripe)}
  ${rows}
</table>
</td></tr></table>
</body></html>`
}
