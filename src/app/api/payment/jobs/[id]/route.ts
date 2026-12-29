import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { validateSession } from '@/lib/auth-utils'
import {
  jobInclude, keepPendingEnd, parseFinishAt, parseJobExtras, parseJobInput, serializeJob, withDerivedFields,
} from '@/lib/payment-store'
import { dayTotalExistsError, dayTotalTaken, lockDayTotal, rebalanceDays, resolveJobCompany } from '@/lib/pay-company-store'
import { fareSettingsOf, parseFareJobDetails, type FareJobDetails } from '@/lib/fare-store'
import { canHaveDriver, clearPayrollPaid, setFareDetails, setFareExtras } from '@/lib/fare-jobs'
import { fareExtras, withFareExtras } from '@/lib/fare-share'
import { moveNotChosen, movesOnPurpose } from '@/lib/company-move'
import { withRepeats } from '@/lib/repeat-clients-store'
import { forgetRating, refreshPaymentRating } from '@/lib/passenger-rating-store'
import { PAID_NEEDS_PROOF, unlinkPaid } from '@/lib/pay-proof'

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
    // Con sus estrellas y propinas, como en la lista
    return NextResponse.json({ success: true, data: (await withRepeats(authResult.user.id, [serializeJob(row)]))[0] })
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
    // Pasarlo a otra compañía va a propósito («Cambiar» en su tarjeta Compañía, que manda
    // `moveCompany`): ni un toque de más ni una versión vieja de la app lo cambian
    if (choice.value.companyId !== current.companyId && !movesOnPurpose(body)) {
      const owner = current.companyId ? await prisma.payCompany.findFirst({ where: { id: current.companyId, userId }, select: { name: true } }) : null
      return NextResponse.json({ success: false, error: moveNotChosen(owner?.name) }, { status: 409 })
    }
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
    let closedAt: { closedAt: Date | null; endPending?: false } | null = null
    // Al cerrarlo, la salida que tenga queda como la de verdad
    if (body.closed === true) closedAt = { closedAt: current.closedAt ?? new Date(), endPending: false }
    else if (body.closed === false) closedAt = { closedAt: null }

    // Regla de seguridad: aquí no se cobra (ni con el botón, ni al cerrarlo, ni
    // desde una versión vieja de la app). Solo queda cobrado con la foto del
    // reporte de pago: «Anotar pago» o «Me pagaron». Volver a por cobrar sí
    if (body.paymentStatus === 'paid' && current.paymentStatus !== 'paid') {
      return NextResponse.json({ success: false, error: PAID_NEEDS_PROOF }, { status: 400 })
    }
    // Uno cobrado no se reabre ni pasa a otra compañía (su foto es de la suya): primero vuelve a por cobrar
    const willBeClosed = closedAt ? closedAt.closedAt !== null : current.closedAt !== null
    const staysPaid = current.paymentStatus === 'paid' && body.paymentStatus !== 'pending'
    if (staysPaid && current.closedAt !== null && !willBeClosed) {
      return NextResponse.json({ success: false, error: 'Este trabajo ya está cobrado: pásalo a por cobrar antes de reabrirlo' }, { status: 400 })
    }
    if (staysPaid && choice.value.companyId !== current.companyId) {
      return NextResponse.json({ success: false, error: 'Este trabajo está cobrado con la foto del reporte de su compañía: pásalo a por cobrar antes de cambiarlo de compañía' }, { status: 400 })
    }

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
    // Total del día: si pasa a otro día (o a esa compañía), ese día no puede tener ya su total
    const dayTotal = choice.value.company?.payType === 'daily_total' ? choice.value.company : null
    const checkDay = dayTotal !== null && (companyId !== current.companyId || date.getTime() !== current.date.getTime())

    const row = await prisma.$transaction(async tx => {
      if (dayTotal && checkDay) {
        await lockDayTotal(tx, dayTotal.id, date)
        if (await dayTotalTaken(tx, userId, dayTotal, date, id)) return null
      }
      const updated = await tx.paymentEntry.update({
        where: { id },
        data: {
          ...withDerivedFields({ ...keepPendingEnd(parsed.value, current), ...finish }, current),
          companyId,
          amountAuto,
          // De otra compañía: ya no es del pago que lo cubría
          ...(companyId !== current.companyId ? { jobPaymentId: null } : {}),
          ...(resetAuto ? { amount: 0, hourlyRate: 0 } : {}),
          ...closedAt,
          // El total del día siempre está completo: queda cerrado, nunca «en curso»
          ...(dayTotal ? { closedAt: current.closedAt ?? new Date(), endPending: false } : {}),
        },
      })
      // Volvió a por cobrar: lo que anotaste que te pagaron se borra (antes de recalcular la
      // tarifa) y ya no tiene la foto que respaldaba el cobro
      if (current.paymentStatus === 'paid' && updated.paymentStatus === 'pending') {
        await clearPayrollPaid(tx, userId, [id])
        await unlinkPaid(tx, userId, [id])
      }
      if (fare && fareDetails) await setFareDetails(tx, userId, updated, fare, fareDetails)
      else if (fare) await setFareExtras(tx, userId, updated, fare, extras.value)
      // El día de antes y el de ahora (por si cambió de fecha o de compañía)
      await rebalanceDays(tx, userId, [
        { companyId: current.companyId, date: current.date },
        { companyId: updated.companyId, date: updated.date },
      ])
      return tx.paymentEntry.findUniqueOrThrow({ where: { id }, include: jobInclude })
    }, { maxWait: 10_000, timeout: 30_000 })
    if (!row) return NextResponse.json({ success: false, error: dayTotalExistsError(dayTotal?.name ?? 'esa compañía') }, { status: 409 })
    // Si cambió el nombre del pasajero, su rating pasa al nombre nuevo
    await refreshPaymentRating(userId, id)
    return NextResponse.json({ success: true, data: (await withRepeats(userId, [serializeJob(row)]))[0] })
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
    await forgetRating(userId, 'payment', id)
    return NextResponse.json({ success: true })
  } catch (error) {
    console.error('Error deleting payment job:', error)
    return NextResponse.json({ success: false, error: 'Error al eliminar el trabajo' }, { status: 500 })
  }
}
