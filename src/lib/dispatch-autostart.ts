// «Comenzar solos a su hora»: viene encendido (el chofer lo apaga en
// Próximos), y los próximos cuya hora de recogida ya llegó empiezan solos, con
// la hora de la recogida (no la de cuando se revisa). Cada uno en su compañía, la que ya
// tiene: aquí nunca se elige ni se cambia, y uno sin compañía no empieza solo
// (lo comienza el chofer cuando dice de cuál es). Tampoco el cancelado ni el
// descartado, ni uno que ya pasó hace más de 3 horas, ni uno cuya hora pasó
// antes de encenderlo. En Por Hora no empieza si ya hay un turno en curso (dos
// a la vez no se puede): ese se comienza a mano al terminar el otro.
//
// Se revisa cada 5 minutos aunque la app esté cerrada (/api/dispatch/poll, que
// llama GitHub) y, con la app abierta, a la hora justa (/api/dispatch/sync).
// Cada trabajo que empieza manda un aviso al teléfono. Solo servidor.

import type { UpcomingJob } from '@prisma/client'
import { prisma } from './prisma'
import { withDispatchTables } from './dispatch-schema'
import { autoStartSinceOf, hasRunningShift, startUpcoming, type StartedJob } from './dispatch-store'
import { autoStartFloor, autoStartOf } from './auto-start'
import { startedAlert } from './job-alerts'
import { sendPushToUser } from './push'

export interface AutoStarted {
  userId: string
  upcomingId: string
  jobNumber: string
  started: StartedJob
}

/** Uno que no pudo empezar solo (se intenta otra vez en la próxima vuelta) */
export interface AutoStartFailure {
  userId: string
  upcomingId: string
  error: string
}

type DueFields = Pick<UpcomingJob, 'status' | 'cancelledAt' | 'pickupAt' | 'payCompanyId' | 'companyId'>

/** ¿Le toca empezar solo ya? (sin contar el turno de Por Hora en curso) */
export function isDue(row: DueFields, since: Date | null, now: Date): boolean {
  if (row.status !== 'upcoming') return false
  const job = { pickupAt: row.pickupAt?.getTime() ?? null, cancelled: row.cancelledAt !== null, hasCompany: Boolean(row.payCompanyId || row.companyId) }
  return autoStartOf(job, since?.getTime() ?? null, now.getTime()) === 'due'
}

/**
 * Comienza los que ya les tocó, de un usuario o de todos los que no lo
 * apagaron. Dice cuáles empezaron y cuáles no pudieron (con el motivo)
 */
export async function autoStartDue(options: { userId?: string; now?: Date } = {}): Promise<{ started: AutoStarted[]; failed: AutoStartFailure[] }> {
  const now = options.now ?? new Date()
  const inboxes = await withDispatchTables(() => prisma.dispatchInbox.findMany({
    where: { autoStartOffAt: null, ...(options.userId ? { userId: options.userId } : {}) },
    select: { id: true, userId: true, autoStartSince: true, autoStartOffAt: true },
  }))
  const result = { started: [] as AutoStarted[], failed: [] as AutoStartFailure[] }
  for (const inbox of inboxes) {
    try {
      // Encendido desde… (la primera vez se anota «desde ahora»)
      const since = await autoStartSinceOf(inbox)
      if (since) await startDueOf(inbox.userId, since, now, result)
    } catch (error) {
      // Los de este usuario se intentan otra vez en la próxima vuelta; los demás siguen
      console.error('Error auto-starting upcoming jobs:', error)
    }
  }
  return result
}

async function startDueOf(userId: string, since: Date, now: Date, result: { started: AutoStarted[]; failed: AutoStartFailure[] }): Promise<void> {
  const rows = await prisma.upcomingJob.findMany({
    where: {
      userId,
      status: 'upcoming',
      cancelledAt: null,
      pickupAt: { lte: now, gte: new Date(autoStartFloor(since.getTime(), now.getTime())) },
      OR: [{ payCompanyId: { not: null } }, { companyId: { not: null } }],
    },
    orderBy: [{ pickupAt: 'asc' }, { createdAt: 'asc' }],
    take: 20,
  })
  let shiftRunning: boolean | null = null
  for (const row of rows) {
    if (!row.pickupAt || !isDue(row, since, now)) continue
    // Por Hora: un turno a la vez
    if (!row.payCompanyId) {
      shiftRunning ??= await hasRunningShift(userId)
      if (shiftRunning) continue
    }
    // En su compañía y con la hora de la recogida
    const outcome = await startUpcoming(userId, row.id, row.pickupAt)
    if (!outcome.ok) {
      // 409: lo comenzó otro pedido al mismo tiempo (o el chofer)
      if (outcome.status === 409) continue
      console.error('Upcoming job did not start on its own:', outcome.error)
      result.failed.push({ userId, upcomingId: row.id, error: outcome.error })
      continue
    }
    if (outcome.value.mode === 'hourly') shiftRunning = true
    result.started.push({ userId, upcomingId: row.id, jobNumber: row.jobNumber, started: outcome.value })
    // Ya lo tenías en la app con ese número: no empezó nada nuevo
    if (!outcome.value.existing) await notify(userId, row, outcome.value, now)
  }
}

/** El aviso al teléfono: sin el pasajero ni la calle con el número */
/** El nombre de la compañía del trabajo (la suya, de Por Pago o de Por Hora) */
async function companyNameOf(userId: string, row: UpcomingJob): Promise<string | null> {
  if (row.payCompanyId) return (await prisma.payCompany.findFirst({ where: { id: row.payCompanyId, userId }, select: { name: true } }))?.name ?? null
  if (row.companyId) return (await prisma.company.findFirst({ where: { id: row.companyId, userId }, select: { name: true } }))?.name ?? null
  return null
}

async function notify(userId: string, row: UpcomingJob, started: StartedJob, now: Date): Promise<void> {
  try {
    // Sin el nombre, el aviso sale igual
    const company = await companyNameOf(userId, row).catch(() => null)
    await sendPushToUser(userId, startedAlert(row, started, now.getTime(), company))
  } catch (error) {
    console.error('Error sending started alert:', error)
  }
}
