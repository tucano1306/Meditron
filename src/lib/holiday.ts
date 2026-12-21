// Las fiestas de fin de año: en diciembre los correos a la oficina llevan unos
// detalles navideños, y el 1 de enero se quitan solos. Con la fecha de Florida.

import { getFloridaDateComponents } from './utils'

export type Holiday = 'christmas' | 'newYear'

/** Qué se celebra ese día: Navidad hasta el 25 y Año Nuevo hasta el 31 */
export function holidayOn(now: Date): Holiday | null {
  const { month, day } = getFloridaDateComponents(now)
  if (month !== 12) return null
  return day <= 25 ? 'christmas' : 'newYear'
}

/** La franja de arriba del correo: rojo, blanco, verde y dorado */
export const HOLIDAY_STRIPE: readonly string[] = ['#c0392b', '#ffffff', '#2e7d4f', '#ffffff', '#d4a537', '#ffffff']

/** El detalle al lado del título del correo */
const HOLIDAY_ICONS: Readonly<Record<Holiday, string>> = { christmas: '🎄', newYear: '🎉' }

/** El detalle de las fiestas al lado del título del correo (nada el resto del año) */
export function holidayIcon(holiday: Holiday | null): string {
  return holiday ? `<span style="float:right;font-size:26px;line-height:1.2;" aria-hidden="true">${HOLIDAY_ICONS[holiday]}</span>` : ''
}
