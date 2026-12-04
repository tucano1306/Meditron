// Fechas como claves YYYY-MM-DD (días de Florida guardados como UTC midnight).
// Sin Prisma ni otras dependencias: lo usan el servidor y la app.

export interface DateRange {
  /** Primer día (YYYY-MM-DD) */
  start: string
  /** Último día, inclusive */
  end: string
}

export function toDateKey(date: Date | string): string {
  return (typeof date === 'string' ? date : date.toISOString()).slice(0, 10)
}

export function dateKeyToUTC(key: string): Date {
  const [y, m, d] = key.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d))
}

export function addDaysToKey(key: string, days: number): string {
  const [y, m, d] = key.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10)
}

/** Días de `from` a `to` (negativo si `to` es antes) */
export function daysBetweenKeys(from: string, to: string): number {
  return Math.round((dateKeyToUTC(to).getTime() - dateKeyToUTC(from).getTime()) / 86_400_000)
}

/** Una semana o menos (un periodo semanal, o el último recortado por un cambio) */
export function isSingleWeek(range: DateRange): boolean {
  return daysBetweenKeys(range.start, range.end) < 7
}

/** 0 = domingo ... 6 = sábado */
export function weekdayOfKey(key: string): number {
  return dateKeyToUTC(key).getUTCDay()
}

/** Semana de 7 días que empieza en `weekStartsOn` y contiene ese día */
export function weekContaining(dateKey: string, weekStartsOn: number): DateRange {
  const offset = (weekdayOfKey(dateKey) - weekStartsOn + 7) % 7
  const start = addDaysToKey(dateKey, -offset)
  return { start, end: addDaysToKey(start, 6) }
}
