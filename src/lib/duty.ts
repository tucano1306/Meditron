// On duty / off duty del chofer: desde cuándo está trabajando (null: off duty).
// Tipos y cálculos sin Prisma, para la app y el servidor.

export interface DutyState {
  /** Desde cuándo está on duty (ISO); null = off duty */
  onDutySince: string | null
}

export interface DutyChange extends DutyState {
  /** Desde cuándo estaba on duty antes del cambio (al pasar a off duty: cuánto trabajó) */
  previousSince: string | null
  /** Desde cuándo estaba off duty antes del cambio (al pasar a on duty: cuánto descansó) */
  previousOffSince: string | null
  /** Momento del cambio (hora del servidor) */
  at: string
}

/** Segundos entre `since` y `until` (on duty u off duty) */
export function dutySeconds(since: string, until: string | number): number {
  const end = typeof until === 'number' ? until : Date.parse(until)
  return Math.max(0, Math.floor((end - Date.parse(since)) / 1000))
}
