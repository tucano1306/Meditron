import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { validateSession } from '@/lib/auth-utils'
import { isDateKey } from '@/lib/input'
import { companyDeletion, companyStats, deleteCompanyWithJobs, parsePayCompanyInput, rebalanceDayPay, serializePayCompany } from '@/lib/pay-company-store'
import { withDispatchTables } from '@/lib/dispatch-schema'
import { fareSettingsOf, recomputeCompanyFares } from '@/lib/fare-store'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

type Context = { params: Promise<{ id: string }> }

/** "1 trabajo", "12 trabajos" */
const countOf = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

// PATCH - Editar una compañía. Si paga por día y cambia el monto, con
// `applyFrom` (YYYY-MM-DD) también se actualizan los días ya anotados desde esa fecha
export async function PATCH(request: NextRequest, context: Context) {
  try {
    const authResult = await validateSession()
    if (!authResult.success) return authResult.response
    const userId = authResult.user.id

    const { id } = await context.params
    const current = await prisma.payCompany.findFirst({ where: { id, userId } })
    if (!current) return NextResponse.json({ success: false, error: 'Compañía no encontrada' }, { status: 404 })

    const body = await request.json()
    const parsed = parsePayCompanyInput(body, true, current)
    if (!parsed.ok) return NextResponse.json({ success: false, error: parsed.error }, { status: 400 })
    if (body.applyFrom !== undefined && body.applyFrom !== null && !isDateKey(body.applyFrom)) {
      return NextResponse.json({ success: false, error: 'Revisa la fecha' }, { status: 400 })
    }

    const result = await prisma.$transaction(async tx => {
      const row = await tx.payCompany.update({ where: { id }, data: parsed.value })
      let updatedDays = 0
      // Lo que toca en los trabajos sin reporte de pago se pone al día con los
      // porcentajes (solo cambian los que no cuadran)
      const fare = fareSettingsOf(row)
      if (fare) await recomputeCompanyFares(tx, userId, id, fare)
      if (row.payType !== 'per_day') {
        // Ya no paga por día: los pagos quedan como están, pero dejan de ser automáticos
        await tx.paymentEntry.updateMany({ where: { userId, companyId: id, amountAuto: true }, data: { amountAuto: false } })
      } else if (typeof body.applyFrom === 'string' && row.rate) {
        const days = await tx.paymentEntry.findMany({
          where: { userId, companyId: id, amountAuto: true, completed: true, date: { gte: new Date(`${body.applyFrom}T00:00:00Z`) } },
          distinct: ['date'],
          select: { date: true },
        })
        for (const { date } of days) {
          if (await rebalanceDayPay(tx, userId, id, date, row.rate)) updatedDays += 1
        }
      }
      return { row, updatedDays }
    })

    const stats = await companyStats(userId)
    return NextResponse.json({ success: true, data: { company: serializePayCompany(result.row, stats.get(id)), updatedDays: result.updatedDays } })
  } catch (error) {
    console.error('Error updating pay company:', error)
    return NextResponse.json({ success: false, error: 'Error al guardar la compañía' }, { status: 500 })
  }
}

// GET - Lo que se va con la compañía si se borra, para decirlo antes de borrarla
export async function GET(_request: NextRequest, context: Context) {
  try {
    const authResult = await validateSession()
    if (!authResult.success) return authResult.response
    const userId = authResult.user.id

    const { id } = await context.params
    const current = await prisma.payCompany.findFirst({ where: { id, userId }, select: { id: true } })
    if (!current) return NextResponse.json({ success: false, error: 'Compañía no encontrada' }, { status: 404 })

    const goes = await withDispatchTables(() => companyDeletion(prisma, userId, id))
    return NextResponse.json({ success: true, data: goes })
  } catch (error) {
    console.error('Error reading pay company deletion:', error)
    return NextResponse.json({ success: false, error: 'No se pudo revisar la compañía' }, { status: 500 })
  }
}

// DELETE - Borrar una compañía. Con trabajos, solo si el pedido trae
// { withJobs: true, jobs: N } con los N que se le mostraron al chofer (la app
// de antes no lo manda: a esa le sigue diciendo que la archive). Se borra solo
// lo de esta compañía; nada pasa a otra.
export async function DELETE(request: NextRequest, context: Context) {
  try {
    const authResult = await validateSession()
    if (!authResult.success) return authResult.response
    const userId = authResult.user.id

    const { id } = await context.params
    const current = await prisma.payCompany.findFirst({ where: { id, userId } })
    if (!current) return NextResponse.json({ success: false, error: 'Compañía no encontrada' }, { status: 404 })

    const body = await request.json().catch(() => null) as { withJobs?: unknown; jobs?: unknown } | null
    const withJobs = body?.withJobs === true

    const result = await withDispatchTables(() => prisma.$transaction(async tx => {
      const goes = await companyDeletion(tx, userId, id)
      if (goes.running) {
        return { error: `Hay un trabajo en curso con ${current.name}. Termínalo antes de borrar la compañía.`, goes }
      }
      if (goes.jobs > 0 && !withJobs) {
        return { error: `Tiene ${countOf(goes.jobs, 'trabajo registrado', 'trabajos registrados')}. Archívala para ocultarla sin perder su historial.`, goes }
      }
      // Cambió desde que se le mostró (otro teléfono): que lo vea antes de borrar
      if (withJobs && body?.jobs !== goes.jobs) {
        return { error: `Ahora ${current.name} tiene ${countOf(goes.jobs, 'trabajo', 'trabajos')}. Revisa y vuelve a borrarla.`, goes }
      }
      await deleteCompanyWithJobs(tx, userId, id)
      return { error: null, goes }
    }, { maxWait: 10_000, timeout: 30_000 }))

    if (result.error) return NextResponse.json({ success: false, error: result.error, data: result.goes }, { status: 409 })
    return NextResponse.json({ success: true, data: result.goes })
  } catch (error) {
    console.error('Error deleting pay company:', error)
    return NextResponse.json({ success: false, error: 'Error al borrar la compañía' }, { status: 500 })
  }
}
