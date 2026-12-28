import { NextRequest, NextResponse } from 'next/server'
import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { validateSession } from '@/lib/auth-utils'
import { jobInclude, parseJobExtras, parseJobInput, serializeJob, withDerivedFields } from '@/lib/payment-store'
import { dayTotalExistsError, dayTotalTaken, lockDayTotal, rebalanceDayPay, resolveJobCompany } from '@/lib/pay-company-store'
import { fareSettingsOf } from '@/lib/fare-store'
import { setFareExtras } from '@/lib/fare-jobs'
import { summarizeJobs } from '@/lib/payment-jobs'
import { jobSearchOrder, jobSearchWhere, parseJobSearch, refineJobs } from '@/lib/payment-search'
import { parsePageRequest } from '@/lib/job-page'
import { jobPage } from '@/lib/job-page-store'
import { withRepeats } from '@/lib/repeat-clients-store'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** Trabajos que se devuelven como máximo */
const MAX_RESULTS = 500
/** Trabajos que se revisan para filtrar por monto u ordenar por $/h */
const MAX_SCAN = 5000

// GET - Trabajos terminados con los filtros de la búsqueda (ver payment-search):
// texto, fechas, cobro, compañías, método, vehículo, propina, monto y orden.
// Los totales son de todo lo encontrado aunque la lista se corte. Con ?limit= va
// por páginas (?cursor= pide la siguiente, ver job-page); sin él, todo de una vez.
export async function GET(request: NextRequest) {
  try {
    const authResult = await validateSession()
    if (!authResult.success) return authResult.response
    const userId = authResult.user.id

    const params = new URL(request.url).searchParams
    const search = parseJobSearch(params)
    const page = parsePageRequest(params)
    if (page) {
      const found = await jobPage(userId, search, page)
      // Con los viajes con cada cliente, contando el suyo (las estrellas de la tarjeta)
      return NextResponse.json({ success: true, data: { ...found, jobs: await withRepeats(userId, found.jobs) } })
    }

    const rows = await prisma.paymentEntry.findMany({
      where: jobSearchWhere(userId, search),
      include: jobInclude,
      orderBy: jobSearchOrder(search),
      take: MAX_SCAN,
    })
    const found = refineJobs(rows.map(serializeJob), search)
    return NextResponse.json({
      success: true,
      data: {
        jobs: await withRepeats(userId, found.slice(0, MAX_RESULTS)),
        totals: summarizeJobs(found),
        truncated: found.length > MAX_RESULTS || rows.length === MAX_SCAN,
      },
    })
  } catch (error) {
    console.error('Error listing payment jobs:', error)
    return NextResponse.json({ success: false, error: 'Error al obtener los trabajos' }, { status: 500 })
  }
}

// POST - Agregar un trabajo ya terminado (sin cronómetro). Con una compañía que
// paga por día y `autoPay`, el pago lo pone la compañía (una vez por día). En
// una de total del día es el total de ese día: uno solo por día (si ya hay,
// responde 409 con el que ya está) y nace cerrado
export async function POST(request: NextRequest) {
  try {
    const authResult = await validateSession()
    if (!authResult.success) return authResult.response
    const userId = authResult.user.id

    const body = await request.json()
    if (!body || typeof body !== 'object' || Array.isArray(body)) return NextResponse.json({ success: false, error: 'Datos inválidos' }, { status: 400 })
    const choice = await resolveJobCompany(userId, body, null)
    if (!choice.ok) return NextResponse.json({ success: false, error: choice.error }, { status: 400 })
    // Compañía de % del viaje: el pago y los gastos del viaje van en la tarifa
    const fare = choice.value.company ? fareSettingsOf(choice.value.company) : null
    // Nace en curso: queda por cobrar hasta que se cierre
    const parsed = parseJobInput({ ...body, paymentStatus: 'pending' }, false, fare !== null)
    if (!parsed.ok) return NextResponse.json({ success: false, error: parsed.error }, { status: 400 })
    const extras = parseJobExtras(body)
    if (!extras.ok) return NextResponse.json({ success: false, error: extras.error }, { status: 400 })

    const data = withDerivedFields(parsed.value, null)
    const dayTotal = choice.value.company?.payType === 'daily_total' ? choice.value.company : null
    const result = await prisma.$transaction(async tx => {
      if (dayTotal) {
        await lockDayTotal(tx, dayTotal.id, data.date as Date)
        const taken = await dayTotalTaken(tx, userId, dayTotal, data.date as Date)
        if (taken) return { taken }
      }
      const created = await tx.paymentEntry.create({
        data: {
          ...(data as Prisma.PaymentEntryUncheckedCreateInput),
          companyId: choice.value.companyId,
          amountAuto: choice.value.amountAuto,
          userId,
          completed: true,
          // El total del día ya está completo: queda cerrado (por cobrar)
          ...(dayTotal ? { closedAt: new Date(), endPending: false } : {}),
        },
      })
      if (fare) await setFareExtras(tx, userId, created, fare, extras.value)
      await rebalanceDayPay(tx, userId, created.companyId, created.date)
      return { row: await tx.paymentEntry.findUniqueOrThrow({ where: { id: created.id }, include: jobInclude }) }
    }, { maxWait: 10_000, timeout: 30_000 })
    if ('taken' in result) {
      return NextResponse.json({ success: false, error: dayTotalExistsError(dayTotal?.name ?? 'esa compañía'), data: { existingId: result.taken } }, { status: 409 })
    }
    return NextResponse.json({ success: true, data: (await withRepeats(userId, [serializeJob(result.row)]))[0] })
  } catch (error) {
    console.error('Error creating payment job:', error)
    return NextResponse.json({ success: false, error: 'Error al guardar el trabajo' }, { status: 500 })
  }
}
