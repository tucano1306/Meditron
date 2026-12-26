// Formatos de pantalla compartidos por las vistas de compañías.

const MONTH_SHORT = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic']

// Las horas en pantalla van siempre en horas y minutos: "5.43 h" se lee como
// 5:43 y son 5:26. Las del reloj (segundos) se cortan al minuto como él; las
// escritas en decimal (una hoja de pago, un talonario) van al minuto más cercano.

/** "12h 30m" (o "45m" si no llega a una hora), cortado al minuto como el reloj: 5:26:50 → "5h 26m" */
export function formatHM(seconds: number): string {
  const hours = Math.floor(seconds / 3600)
  const minutes = Math.floor((seconds % 3600) / 60)
  if (hours === 0) return `${minutes}m`
  return `${hours}h ${String(minutes).padStart(2, '0')}m`
}

/**
 * Lo trabajado en un trabajo, igual que su reloj: "5h 26m", o "5h 26m 50s" si
 * tiene segundos (los del cronómetro), que también se cobran.
 */
export function formatWorked(seconds: number): string {
  const rest = Math.floor(Math.max(0, seconds)) % 60
  return rest === 0 ? formatHM(seconds) : `${formatHM(seconds)} ${String(rest).padStart(2, '0')}s`
}

/** Horas que salen de los segundos del reloj (segundos / 3600, sin redondear), como `formatHM` */
export function formatClockHours(hours: number): string {
  return formatHM(Math.round(Math.max(0, hours) * 3600))
}

/** Minutos enteros como "5h 26m" (o "26m") */
function minutesHM(total: number): string {
  const hours = Math.floor(total / 60)
  const minutes = total % 60
  if (hours === 0) return `${minutes}m`
  return `${hours}h ${String(minutes).padStart(2, '0')}m`
}

/** Horas escritas en decimal (una hoja de pago, un talonario, una garantía), al minuto más cercano: 5.43 → "5h 26m" */
export function formatHoursHM(hours: number): string {
  return minutesHM(Math.round(Math.max(0, hours) * 60))
}

/** Segundos del reloj, cortos para las gráficas: "4h30", "38h", "45m" */
export function formatHMShort(seconds: number): string {
  const total = Math.floor(Math.max(0, seconds) / 60)
  const h = Math.floor(total / 60)
  const m = total % 60
  if (h === 0) return `${m}m`
  return m === 0 ? `${h}h` : `${h}h${String(m).padStart(2, '0')}`
}

/**
 * Horas como las escribe una hoja de pago o un talonario (en decimal), con sus
 * minutos al lado si no son horas justas: "5.43 h (5h 26m)", "5.00 h". Para las
 * cuentas de la hoja (horas × tarifa), que se comprueban con el decimal.
 * `seconds`: si las horas salen del reloj, para que los minutos cuadren con él.
 */
export function formatDecimalHours(hours: number, seconds?: number): string {
  const decimal = hours.toFixed(2)
  if (decimal.endsWith('.00')) return `${decimal} h`
  return `${decimal} h (${seconds === undefined ? formatHoursHM(hours) : formatHM(seconds)})`
}

/** Tiempo de un viaje: "28 min" o "1 h 05 min" */
export function formatTripMinutes(minutes: number): string {
  const hours = Math.floor(minutes / 60)
  const rest = Math.round(minutes % 60)
  if (hours === 0) return `${rest} min`
  return `${hours} h ${String(rest).padStart(2, '0')} min`
}

/** Distancia de un viaje: "12.4 mi" */
export function formatMiles(miles: number): string {
  return `${Number.isInteger(miles) ? miles : miles.toFixed(1)} mi`
}

const DAY_SHORT = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb']

/** El día de la semana de una fecha YYYY-MM-DD: "Lun" */
export function weekdayShort(key: string): string {
  const [y, m, d] = key.split('-').map(Number)
  return DAY_SHORT[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]
}

/** "Lun 7 dic → Dom 13 dic": la semana con sus fechas, como la trae el reporte de pago */
export function formatWeekTitle(start: string, end: string): string {
  const day = (key: string) => {
    const [, m, d] = key.split('-').map(Number)
    return `${weekdayShort(key)} ${d} ${MONTH_SHORT[m - 1]}`
  }
  return `${day(start)} → ${day(end)}`
}

/** El año de la semana ("2026"), o los dos si cruza de un año a otro ("2026–2027") */
export function weekYears(start: string, end: string): string {
  const first = start.slice(0, 4)
  const last = end.slice(0, 4)
  return first === last ? first : `${first}–${last}`
}

/** "5–11 oct" o "28 sep – 4 oct" */
export function formatRange(start: string, end: string): string {
  const [, m1, d1] = start.split('-').map(Number)
  const [, m2, d2] = end.split('-').map(Number)
  if (m1 === m2) return `${d1}–${d2} ${MONTH_SHORT[m2 - 1]}`
  return `${d1} ${MONTH_SHORT[m1 - 1]} – ${d2} ${MONTH_SHORT[m2 - 1]}`
}

/** Color de texto legible sobre el color (#rrggbb) de una compañía */
export function textOn(hex: string): string {
  const n = Number.parseInt(hex.slice(1), 16)
  const luminance = 0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)
  return luminance > 150 ? '#37352f' : '#ffffff'
}

/** El gris casi negro con que nacen las compañías: sobre el fondo del modo oscuro no se vería */
const COMPANY_INK = '#37352f'

const isCompanyInk = (hex: string) => hex.toLowerCase() === COMPANY_INK

/**
 * El color de la compañía para puntos, rayas, barras y letras sobre el fondo de la app.
 * Es el mismo color, salvo el casi negro, que en modo oscuro pasa a un gris claro (--company-ink).
 * No sirve para un fondo con letras blancas encima: ahí va el color tal cual.
 */
export function shownColor(hex: string): string {
  return isCompanyInk(hex) ? 'rgb(var(--company-ink))' : hex
}

/** Color de una marca (✓) encima de shownColor(hex): blanco, y oscuro sobre el gris claro del modo oscuro */
export function onShownColor(hex: string): string {
  return isCompanyInk(hex) ? 'rgb(var(--bg-white))' : '#ffffff'
}

/** El color de la compañía con transparencia (0–1); el casi negro sigue al modo oscuro como en shownColor */
export function withAlpha(hex: string, alpha: number): string {
  const value = Math.round(Math.min(1, Math.max(0, alpha)) * 255)
  if (isCompanyInk(hex)) return `rgb(var(--company-ink) / ${(value / 255).toFixed(4)})`
  return `${hex}${value.toString(16).padStart(2, '0')}`
}
