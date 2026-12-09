// On duty / off duty del chofer: desde cuándo está trabajando (null: off duty)
// y sus pausas (el reloj se para, p. ej. en casa entre dos trabajos).
// Tipos y cálculos sin Prisma, para la app y el servidor.

export interface DutyState {
  /** Desde cuándo está on duty (ISO); null = off duty */
  onDutySince: string | null
  /** En pausa desde (ISO); null = el reloj corre (o está off duty) */
  pausedAt: string | null
  /** Segundos de las pausas ya terminadas de este on duty */
  pausedSeconds: number
}

/** on/off: empezar o terminar el día; pause/resume: parar o seguir el reloj */
export type DutyAction = 'on' | 'off' | 'pause' | 'resume'

export interface DutyChange extends DutyState {
  /** Qué cambió; null si ya estaba así */
  action: DutyAction | null
  /** Desde cuándo estaba on duty antes del cambio (al pasar a off duty: cuánto trabajó) */
  previousSince: string | null
  /** Desde cuándo estaba off duty antes del cambio (al pasar a on duty: cuánto descansó) */
  previousOffSince: string | null
  /** Al seguir: desde cuándo estaba en pausa */
  previousPausedAt: string | null
  /** Segundos trabajados del on duty hasta el cambio, sin las pausas */
  worked: number
  /** Segundos en pausa del on duty hasta el cambio */
  paused: number
  /** Hasta cuándo trabajó: al terminar el día en pausa, cuando empezó la pausa */
  workEnd: string
  /** Momento del cambio (hora del servidor) */
  at: string
}

/** Segundos entre `since` y `until` (on duty, off duty o en pausa) */
export function dutySeconds(since: string, until: string | number): number {
  const end = typeof until === 'number' ? until : Date.parse(until)
  return Math.max(0, Math.floor((end - Date.parse(since)) / 1000))
}

/** Segundos en pausa del on duty hasta `until` (las terminadas y la de ahora) */
export function pausedSecondsOf(state: DutyState, until: string | number): number {
  return state.pausedSeconds + (state.pausedAt ? dutySeconds(state.pausedAt, until) : 0)
}

/** Segundos trabajados del on duty hasta `until`, sin las pausas (en pausa no avanza) */
export function workedSecondsOf(state: DutyState, until: string | number): number {
  if (!state.onDutySince) return 0
  return Math.max(0, dutySeconds(state.onDutySince, until) - pausedSecondsOf(state, until))
}
