import { NextRequest, NextResponse } from 'next/server'
import { validateSession } from '@/lib/auth-utils'
import { prisma } from '@/lib/prisma'
import { dutySeconds, pausedSecondsOf, workedSecondsOf, type DutyAction, type DutyChange, type DutyState } from '@/lib/duty'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const ACTIONS: readonly string[] = ['on', 'off', 'pause', 'resume'] satisfies DutyAction[]

const DUTY_SELECT = { onDutySince: true, offDutySince: true, dutyPausedAt: true, dutyPausedSeconds: true } as const

interface DutyRow {
  onDutySince: Date | null
  dutyPausedAt: Date | null
  dutyPausedSeconds: number
}

/** El estado como lo ve la app (off duty: sin pausas) */
function stateOf(row: DutyRow | null): DutyState {
  const since = row?.onDutySince ?? null
  return {
    onDutySince: since?.toISOString() ?? null,
    pausedAt: since ? row?.dutyPausedAt?.toISOString() ?? null : null,
    pausedSeconds: since ? row?.dutyPausedSeconds ?? 0 : 0,
  }
}

/** { action } o, desde apps abiertas con la versión anterior, { onDuty } */
function actionOf(body: unknown): DutyAction | null {
  if (!body || typeof body !== 'object') return null
  const { action, onDuty } = body as { action?: unknown; onDuty?: unknown }
  if (typeof action === 'string' && ACTIONS.includes(action)) return action as DutyAction
  if (typeof onDuty === 'boolean') return onDuty ? 'on' : 'off'
  return null
}

// GET - Si el chofer está on duty, desde cuándo y sus pausas
export async function GET() {
  try {
    const authResult = await validateSession()
    if (!authResult.success) return authResult.response
    const user = await prisma.user.findUnique({ where: { id: authResult.user.id }, select: DUTY_SELECT })
    return NextResponse.json({ success: true, data: stateOf(user) })
  } catch (error) {
    console.error('Error getting duty status:', error)
    return NextResponse.json({ success: false, error: 'Error al cargar tu estado' }, { status: 500 })
  }
}

// PUT { action: 'on' | 'off' | 'pause' | 'resume' }
// - on: empieza el día (desde ahora); off: lo termina (en pausa, desde que
//   empezó la pausa: ahí dejó de trabajar).
// - pause: para el reloj (en casa entre dos trabajos); resume: lo sigue.
// Si ya estaba así, no cambia nada (action: null). Devuelve lo que trabajó
// (sin las pausas), lo que descansó y lo que estuvo en pausa.
export async function PUT(request: NextRequest) {
  try {
    const authResult = await validateSession()
    if (!authResult.success) return authResult.response
    const requested = actionOf(await request.json().catch(() => null))
    if (!requested) return NextResponse.json({ success: false, error: 'Datos inválidos' }, { status: 400 })

    const userId = authResult.user.id
    const now = new Date()
    const current = await prisma.user.findUnique({ where: { id: userId }, select: DUTY_SELECT })
    if (!current) return NextResponse.json({ success: false, error: 'Usuario no encontrado' }, { status: 404 })

    const since = current.onDutySince
    const pausedAt = since ? current.dutyPausedAt : null
    const pausedSeconds = since ? current.dutyPausedSeconds : 0
    // En pausa, el trabajo terminó cuando empezó la pausa
    const workEnd = requested === 'off' && pausedAt ? pausedAt : now

    let update: Parameters<typeof prisma.user.updateMany>[0]['data'] | null = null
    if (requested === 'on' && !since) {
      update = { onDutySince: now, offDutySince: null, dutyPausedAt: null, dutyPausedSeconds: 0 }
    } else if (requested === 'off' && since) {
      update = { onDutySince: null, offDutySince: workEnd, dutyPausedAt: null, dutyPausedSeconds: 0 }
    } else if (requested === 'pause' && since && !pausedAt) {
      update = { dutyPausedAt: now }
    } else if (requested === 'resume' && since && pausedAt) {
      update = { dutyPausedAt: null, dutyPausedSeconds: pausedSeconds + dutySeconds(pausedAt.toISOString(), now.getTime()) }
    }

    // Solo si nadie lo cambió mientras tanto (otro teléfono)
    const applied = update
      ? (await prisma.user.updateMany({
          where: { id: userId, onDutySince: current.onDutySince, dutyPausedAt: current.dutyPausedAt },
          data: update,
        })).count > 0
      : false
    const after = applied ? await prisma.user.findUnique({ where: { id: userId }, select: DUTY_SELECT }) : current

    const before: DutyState = stateOf(current)
    const data: DutyChange = {
      ...stateOf(after),
      action: applied ? requested : null,
      previousSince: since?.toISOString() ?? null,
      previousOffSince: applied && requested === 'on' ? current.offDutySince?.toISOString() ?? null : null,
      previousPausedAt: applied && requested === 'resume' ? pausedAt?.toISOString() ?? null : null,
      worked: workedSecondsOf(before, workEnd.getTime()),
      paused: pausedSecondsOf(before, workEnd.getTime()),
      workEnd: workEnd.toISOString(),
      at: now.toISOString(),
    }
    return NextResponse.json({ success: true, data })
  } catch (error) {
    console.error('Error saving duty status:', error)
    return NextResponse.json({ success: false, error: 'No se pudo cambiar tu estado' }, { status: 500 })
  }
}
