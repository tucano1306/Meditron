// «Comenzar solos a su hora»: cuándo un próximo empieza solo. La misma regla
// para el servidor, que los comienza (src/lib/dispatch-autostart.ts), y para la
// tarjeta de Próximos, que dice a qué hora empieza. Sin Prisma: se puede probar
// solo.

/** Pasada la hora de la recogida, lo que se espera como mucho: más tarde ya no empieza solo */
export const AUTO_START_LATE_MS = 3 * 3600 * 1000
/** Al encenderlo también empiezan los que su hora pasó hace muy poco */
export const AUTO_START_GRACE_MS = 15 * 60 * 1000

/** La recogida más vieja que todavía empieza sola: no de antes de encenderlo (con su margen) ni de hace más de 3 horas */
export function autoStartFloor(since: number, now: number): number {
  return Math.max(since - AUTO_START_GRACE_MS, now - AUTO_START_LATE_MS)
}

export interface AutoStartJob {
  /** La recogida (ms); null si el correo no trajo la hora */
  pickupAt: number | null
  cancelled: boolean
  /** Ya tiene compañía: uno sin compañía no empieza solo */
  hasCompany: boolean
}

/**
 * Qué pasa con un próximo: 'later' empieza solo a su hora; 'due' ya le tocó
 * (empieza en un momento); 'missed' ya no empieza solo porque su hora pasó
 * antes de encenderlo o hace más de 3 horas (lo comienza el chofer); 'none' no
 * empieza solo: está apagado, no tiene hora o compañía, o lo cancelaron.
 * `since`: desde cuándo está encendido (null: apagado).
 */
export function autoStartOf(job: AutoStartJob, since: number | null, now: number): 'later' | 'due' | 'missed' | 'none' {
  if (since === null || job.pickupAt === null || job.cancelled || !job.hasCompany) return 'none'
  if (job.pickupAt > now) return 'later'
  return job.pickupAt >= autoStartFloor(since, now) ? 'due' : 'missed'
}
