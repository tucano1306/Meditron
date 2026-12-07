import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { validateSession } from '@/lib/auth-utils'
import { jobInclude, parseFinishAt, parseJobExtras, parseJobInput, serializeJob, withDerivedFields } from '@/lib/payment-store'
import { rebalanceDays, resolveJobCompany } from '@/lib/pay-company-store'
import { fareSettingsOf, parseFareJobDetails, type FareJobDetails } from '@/lib/fare-store'
import { canHaveDriver, setFareDetails, setFareExtras } from '@/lib/fare-jobs'
import { fareExtras, withFareExtras } from '@/lib/fare-share'
import { parseMeterInput, type TripMeterValues } from '@/lib/trip-meter'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

type Context = { params: Promise<{ id: string }> }

async function findOwnJob(userId: string, id: string) {
  return prisma.paymentEntry.findFirst({ where: { id, userId, completed: true } })
}

// GET - Un trabajo terminado (para refrescar la hoja tras subir una captura)
export async function GET(_request: NextRequest, context: Context) {
  try {
    const authResult = await validateSession()
    if (!authResult.success) return authResult.response
    const { id } = await context.params
    const row = await prisma.paymentEntry.findFirst({ where: { id, userId: authResult.user.id, completed: true }, include: jobInclude })
    if (!row) return NextResponse.json({ success: false, error: 'Trabajo no encontrado' }, { status: 404 })
    return NextResponse.json({ success: true, data: serializeJob(row) })
  } catch (error) {
    console.error('Error getting payment job:', error)
    return NextResponse.json({ success: false, error: 'Error al cargar el trabajo' }, { status: 500 })
  }
}

// PATCH - Editar un trabajo terminado (solo los campos que vienen)
export async function PATCH(request: NextRequest, context: Context) {
  try {
    const authResult = await validateSession()
    if (!authResult.success) return authResult.response
    const userId = authResult.user.id

    const { id } = await context.params
    const current = await findOwnJob(userId, id)
    if (!current) return NextResponse.json({ success: false, error: 'Trabajo no encontrado' }, { status: 404 })

    const body = await request.json()
    if (!body || typeof body !== 'object' || Array.isArray(body)) return NextResponse.json({ success: false, error: 'Datos inválidos' }, { status: 400 })
    const choice = await resolveJobCompany(userId, body, current)
    if (!choice.ok) return NextResponse.json({ success: false, error: choice.error }, { status: 400 })
    // Compañía de % del viaje: el pago y los gastos del viaje van en la tarifa
    const fare = choice.value.company ? fareSettingsOf(choice.value.company) : null
    const parsed = parseJobInput(body, true, fare !== null)
    if (!parsed.ok) return NextResponse.json({ success: false, error: parsed.error }, { status: 400 })
    const extras = parseJobExtras(body)
    if (!extras.ok) return NextResponse.json({ success: false, error: extras.error }, { status: 400 })
    // Cerrar (terminado) o reabrir (en curso) el trabajo
    if (body.closed !== undefined && typeof body.closed !== 'boolean') {
      return NextResponse.json({ success: false, error: 'Datos inválidos' }, { status: 400 })
    }
    // Trip del tablero (opcional): las lecturas que vienen (null = borrarla)
    let meter: Partial<TripMeterValues> = {}
    if (body.meter !== undefined) {
      const parsedMeter = parseMeterInput(body.meter)
      if (!parsedMeter.ok) return NextResponse.json({ success: false, error: parsedMeter.error }, { status: 400 })
      meter = parsedMeter.value
    }
    let closedAt: { closedAt: Date | null; endPending?: false } | null = null
    // Al cerrarlo, la salida que tenga queda como la de verdad
    if (body.closed === true) closedAt = { closedAt: current.closedAt ?? new Date(), endPending: false }
    else if (body.closed === false) closedAt = { closedAt: null }

    // «Terminar trabajo»: la salida es la hora del teléfono
    let finish: { endTime: Date; duration: number; endPending: false } | null = null
    if (body.finishAt !== undefined) {
      if (body.date !== undefined || body.start !== undefined || body.end !== undefined) {
        return NextResponse.json({ success: false, error: 'Datos inválidos' }, { status: 400 })
      }
      const finished = parseFinishAt(body.finishAt, current.startTime)
      if (!finished.ok) return NextResponse.json({ success: false, error: finished.error }, { status: 400 })
      finish = { ...finished.value, endPending: false }
    }

    // Al editar todo el trabajo de una compañía de % del viaje: su tarifa y los
    // datos del viaje. Los tolls, parking y misceláneos escritos aparte mandan.
    let fareDetails: FareJobDetails | null = null
    if (body.fare !== undefined && body.fare !== null) {
      if (!fare) return NextResponse.json({ success: false, error: 'La tarifa es solo para compañías que pagan un % de cada viaje' }, { status: 400 })
      if (typeof body.fare !== 'object' || Array.isArray(body.fare)) return NextResponse.json({ success: false, error: 'Datos inválidos' }, { status: 400 })
      const details = parseFareJobDetails(body.fare as Record<string, unknown>, canHaveDriver(fare))
      if (!details.ok) return NextResponse.json({ success: false, error: details.error }, { status: 400 })
      const charges = withFareExtras(details.value.charges, { ...fareExtras(details.value.charges), ...extras.value })
      if (charges.length === 0) return NextResponse.json({ success: false, error: 'Agrega las líneas de la tarifa del viaje' }, { status: 400 })
      fareDetails = { ...details.value, charges }
    }

    // Si deja de ser automático, necesita un pago escrito
    const { companyId, amountAuto } = choice.value
    const touchesPay = body.amount !== undefined || body.autoPay !== undefined || body.companyId !== undefined
    const amount = typeof parsed.value.amount === 'number' ? parsed.value.amount : current.amount ?? 0
    if (!fare && touchesPay && !amountAuto && amount <= 0) {
      return NextResponse.json({ success: false, error: 'Escribe cuánto te pagaron' }, { status: 400 })
    }

    // Al pasar a automático, o a otro día o compañía, el pago lo vuelve a poner
    // la compañía (no se arrastra un monto escrito a mano ni el de otro día)
    const date = parsed.value.date instanceof Date ? parsed.value.date : current.date
    const resetAuto = amountAuto && (!current.amountAuto || companyId !== current.companyId || date.getTime() !== current.date.getTime())

    const row = await prisma.$transaction(async tx => {
      const updated = await tx.paymentEntry.update({
        where: { id },
        data: {
          ...withDerivedFields({ ...parsed.value, ...finish }, current),
          companyId,
          amountAuto,
          ...(resetAuto ? { amount: 0, hourlyRate: 0 } : {}),
          ...closedAt,
          ...meter,
        },
      })
      if (fare && fareDetails) await setFareDetails(tx, userId, updated, fare, fareDetails)
      else if (fare) await setFareExtras(tx, userId, updated, fare, extras.value)
      // El día de antes y el de ahora (por si cambió de fecha o de compañía)
      await rebalanceDays(tx, userId, [
        { companyId: current.companyId, date: current.date },
        { companyId: updated.companyId, date: updated.date },
      ])
      return tx.paymentEntry.findUniqueOrThrow({ where: { id }, include: jobInclude })
    }, { maxWait: 10_000, timeout: 30_000 })
    return NextResponse.json({ success: true, data: serializeJob(row) })
  } catch (error) {
    console.error('Error updating payment job:', error)
    return NextResponse.json({ success: false, error: 'Error al guardar el trabajo' }, { status: 500 })
  }
}

// DELETE - Eliminar un trabajo terminado (el pago del día pasa a otro registro de ese día)
export async function DELETE(_request: NextRequest, context: Context) {
  try {
    const authResult = await validateSession()
    if (!authResult.success) return authResult.response
    const userId = authResult.user.id

    const { id } = await context.params
    const current = await findOwnJob(userId, id)
    if (!current) return NextResponse.json({ success: false, error: 'Trabajo no encontrado' }, { status: 404 })

    await prisma.$transaction(async tx => {
      await tx.paymentEntry.delete({ where: { id } })
      await rebalanceDays(tx, userId, [{ companyId: current.companyId, date: current.date }])
    })
    return NextResponse.json({ success: true })
  } catch (error) {
    console.error('Error deleting payment job:', error)
    return NextResponse.json({ success: false, error: 'Error al eliminar el trabajo' }, { status: 500 })
  }
}
