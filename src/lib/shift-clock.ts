// Reloj del turno en curso de Por Hora, con sus pausas, y cómo queda al
// corregir su hora de inicio. Sin Prisma: lo usan el servidor (al guardar) y
// la app (la vista previa), para que den lo mismo.

export interface ShiftClock {
  readonly startTime: Date
  /** En pausa desde (null: corriendo) */
  readonly pausedAt: Date | null
  /** Desde cuándo corre el tramo actual (null: todavía sin pausas) */
  readonly lastResumeTime: Date | null
  /** Segundos trabajados de los tramos ya cerrados */
  readonly accumulatedSeconds: number
}

export type ShiftStartMove =
  | {
      readonly ok: true
      readonly clock: ShiftClock
      /** La hora nueva cae después de que empezó una pausa: cuenta seguido desde ahí, sin las pausas */
      readonly dropsPauses: boolean
    }
  /** En pausa ahora: el inicio no puede ser después de que empezó la pausa */
  | { readonly ok: false; readonly pausedAt: Date }

const secondsBetween = (from: Date, to: Date) => Math.round((to.getTime() - from.getTime()) / 1000)

/** Segundos trabajados del turno hasta `now` (sin las pausas) */
export function shiftWorkedSeconds(clock: ShiftClock, now: number): number {
  if (clock.pausedAt) return Math.max(0, clock.accumulatedSeconds)
  const from = clock.lastResumeTime ?? clock.startTime
  return Math.max(0, clock.accumulatedSeconds + Math.floor((now - from.getTime()) / 1000))
}

/**
 * El turno con otra hora de inicio:
 * - Sin pausas: cuenta desde la hora nueva.
 * - Con pausas, si la hora nueva cae antes de la primera pausa: se suma o se
 *   quita la diferencia y las pausas quedan igual.
 * - Si cae después de que empezó una pausa: el chofer dice que trabaja desde
 *   esa hora, así que cuenta seguido desde ahí y se quitan las pausas. En
 *   pausa ahora, cuenta desde la hora nueva hasta que empezó la pausa.
 */
export function moveShiftStart(clock: ShiftClock, newStart: Date): ShiftStartMove {
  const hadPauses = clock.pausedAt !== null || clock.lastResumeTime !== null
  if (!hadPauses) return { ok: true, clock: { ...clock, startTime: newStart }, dropsPauses: false }

  const accumulated = clock.accumulatedSeconds + secondsBetween(newStart, clock.startTime)
  if (accumulated >= 0) {
    return { ok: true, clock: { ...clock, startTime: newStart, accumulatedSeconds: accumulated }, dropsPauses: false }
  }

  if (clock.pausedAt) {
    if (newStart.getTime() >= clock.pausedAt.getTime()) return { ok: false, pausedAt: clock.pausedAt }
    return {
      ok: true,
      clock: { startTime: newStart, pausedAt: clock.pausedAt, lastResumeTime: null, accumulatedSeconds: secondsBetween(newStart, clock.pausedAt) },
      dropsPauses: true,
    }
  }
  return { ok: true, clock: { startTime: newStart, pausedAt: null, lastResumeTime: null, accumulatedSeconds: 0 }, dropsPauses: true }
}

const dateOf = (value: unknown): Date | null => {
  if (typeof value !== 'string' && !(value instanceof Date)) return null
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? null : date
}

/** El reloj de un turno que llegó del servidor (null si faltan datos) */
export function parseShiftClock(raw: unknown): ShiftClock | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const startTime = dateOf(r.startTime)
  if (!startTime || typeof r.accumulatedSeconds !== 'number') return null
  return { startTime, pausedAt: dateOf(r.pausedAt), lastResumeTime: dateOf(r.lastResumeTime), accumulatedSeconds: r.accumulatedSeconds }
}
