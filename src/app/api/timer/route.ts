import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { validateSession } from '@/lib/auth-utils'
import { getOrCreateWeek, updateWeekTotals, updateMonthSummary } from '@/lib/week-utils'
import { clientNow, parseClientDateTime, getFloridaDateComponents } from '@/lib/utils'
import { breakRuleOf, breakToDeduct, rateFor, toDateKey } from '@/lib/companies'
import { recalculateCompanyAmounts } from '@/lib/pay-periods'
import { hourlyAmount } from '@/lib/job-pay'
import { extrasOf, followGuide, guideExtras, guideOf, NO_EXTRAS } from '@/lib/pay-guide'
import { getUserCompanies, newJobCompanyError, resolveNewJobCompany, resolveWriteCompany } from '@/lib/company-store'
import { lastEndTime, validateStartTime } from '@/lib/timer-start'
import { moveShiftStart, shiftWorkedSeconds } from '@/lib/shift-clock'
import { parseEntryTexts, parseTripFields, type TripFieldValues } from '@/lib/input'
import { movesOnPurpose, runningMoveNotChosen } from '@/lib/company-move'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// POST - Iniciar timer
/** La compañía no usa cronómetro: sus horas se anotan a mano */
function timerOffError(companyName: string): string {
  return `${companyName} no usa cronómetro. Anota las horas a mano o actívalo en su configuración.`
}

export async function POST(request: NextRequest) {
  try {
    const authResult = await validateSession()
    if (!authResult.success) {
      return authResult.response
    }

    const userId = authResult.user.id
    
    // Obtener la hora del cliente (UTC) si se envía, sino usar hora actual UTC
    let now: Date
    let companyId: unknown
    let requestedStart: Date | null = null
    try {
      const body = await request.json()
      now = clientNow(body.clientTime)
      companyId = body.companyId
      // Se olvidó iniciar el cronómetro: empieza desde una hora anterior
      if (body.startTime) requestedStart = parseClientDateTime(String(body.startTime))
    } catch {
      now = new Date()
    }

    if (requestedStart) {
      const startError = await validateStartTime(userId, requestedStart)
      if (startError) {
        return NextResponse.json({ success: false, error: startError }, { status: 400 })
      }
      now = requestedStart
    }

    // El turno nuevo va en la compañía elegida (con varias, no se adivina)
    const company = await resolveNewJobCompany(userId, companyId)
    if (!company) {
      return NextResponse.json({ success: false, error: newJobCompanyError(companyId) }, { status: 400 })
    }
    if (!company.timerEnabled) {
      return NextResponse.json({ success: false, error: timerOffError(company.name) }, { status: 400 })
    }

    // Verificar si hay un timer activo para este usuario
    const activeEntry = await prisma.timeEntry.findFirst({
      where: {
        endTime: null,
        userId
      }
    })

    if (activeEntry) {
      return NextResponse.json(
        { success: false, error: 'Ya hay un timer activo' },
        { status: 400 }
      )
    }

    // Obtener o crear la semana actual (usando hora de Florida para determinar semana)
    const week = await getOrCreateWeek(now, userId)

    // Crear fecha basada en zona horaria de Florida (para agrupar por día)
    const floridaComponents = getFloridaDateComponents(now)
    const localDate = new Date(Date.UTC(floridaComponents.year, floridaComponents.month - 1, floridaComponents.day))

    // Crear nueva entrada de tiempo (startTime en UTC)
    const entry = await prisma.timeEntry.create({
      data: {
        startTime: now,
        date: localDate,
        weekId: week.id,
        userId,
        companyId: company.id
      }
    })

    return NextResponse.json({
      success: true,
      data: {
        entry,
        message: 'Timer iniciado'
      }
    })
  } catch (error) {
    console.error('Error starting timer:', error)
    return NextResponse.json(
      { success: false, error: 'Error al iniciar el timer' },
      { status: 500 }
    )
  }
}

// PUT - Detener timer
export async function PUT(request: NextRequest) {
  try {
    const authResult = await validateSession()
    if (!authResult.success) {
      return authResult.response
    }

    const userId = authResult.user.id
    
    // Obtener la hora del cliente (UTC), jobNumber y vehicle si se envía
    let now = new Date()
    let body: Record<string, unknown> = {}
    try {
      body = await request.json()
      now = clientNow(body.clientTime)
    } catch {
      // Sin body: se termina ahora y sin cambiar los datos del trabajo
    }
    const texts = parseEntryTexts(body)
    if (!texts.ok) {
      return NextResponse.json({ success: false, error: texts.error }, { status: 400 })
    }
    const { jobNumber, vehicle, observation, serviceType } = texts.value

    // Asegura que el turno tenga compañía (los creados antes de existir las compañías)
    await getUserCompanies(userId)

    // Buscar timer activo del usuario
    const activeEntry = await prisma.timeEntry.findFirst({
      where: {
        endTime: null,
        userId
      },
      include: {
        week: true
      }
    })

    if (!activeEntry) {
      return NextResponse.json(
        { success: false, error: 'No hay timer activo' },
        { status: 400 }
      )
    }

    // Calcular duración en segundos (respetando tiempo pausado)
    const isPaused = activeEntry.pausedAt !== null
    let duration: number
    if (isPaused) {
      duration = activeEntry.accumulatedSeconds
    } else {
      const resumeRef = activeEntry.lastResumeTime ?? activeEntry.startTime
      duration = activeEntry.accumulatedSeconds + Math.floor(
        (now.getTime() - new Date(resumeRef).getTime()) / 1000
      )
    }

    // Calcular la fecha correcta basada en la hora de FIN en Florida
    // Esto asegura que si terminas a las 2am del día 2, la fecha sea del día 2
    const floridaEndComponents = getFloridaDateComponents(now)
    const correctDate = new Date(Date.UTC(floridaEndComponents.year, floridaEndComponents.month - 1, floridaEndComponents.day))

    // Monto con la tarifa vigente de la compañía del turno (el overtime se ajusta abajo)
    const company = await resolveWriteCompany(userId, activeEntry.companyId)
    if (!company) {
      return NextResponse.json({ success: false, error: 'Compañía no encontrada' }, { status: 400 })
    }

    // Break sin pago de la compañía, salvo que se haya quitado en este turno.
    // Lo que se pausó el cronómetro cuenta como break (no se descuenta dos veces)
    const shiftSeconds = Math.floor((now.getTime() - activeEntry.startTime.getTime()) / 1000)
    const breakSeconds = activeEntry.breakSeconds === 0 ? 0 : breakToDeduct(breakRuleOf(company), shiftSeconds, duration)
    duration -= breakSeconds

    // Lo acordado con la compañía: la hora y la propina de ese vehículo, el driving time de la nota y las horas garantizadas
    const dateKey = toDateKey(correctDate)
    const job = {
      vehicle: vehicle || activeEntry.vehicle,
      observation: observation === undefined ? activeEntry.observation : observation,
    }
    const extras = followGuide(extrasOf(activeEntry), NO_EXTRAS, guideExtras(guideOf(company, dateKey, job.vehicle), { vehicle: job.vehicle, note: job.observation, seconds: duration }))
    const calculatedAmount = hourlyAmount(duration, rateFor(company, dateKey, job.vehicle), extras)

    // Recalcular la semana correcta basada en la fecha de fin (por si cruzó límite de semana)
    const correctWeek = await getOrCreateWeek(now, userId)
    const weekChanged = correctWeek.id !== activeEntry.weekId

    // Actualizar entrada con duración, monto calculado, fecha correcta y semana correcta
    let updatedEntry = await prisma.timeEntry.update({
      where: { id: activeEntry.id },
      data: {
        endTime: now,
        duration,
        breakSeconds,
        calculatedAmount,
        ...extras,
        jobNumber: jobNumber || activeEntry.jobNumber,
        ...job,
        serviceType: serviceType === undefined ? activeEntry.serviceType : serviceType,
        companyId: company.id,
        date: correctDate,
        weekId: correctWeek.id
      }
    })

    // Actualizar totales de la semana anterior si cambió
    if (weekChanged) {
      await updateWeekTotals(activeEntry.weekId, userId)
      // Actualizar resumen mensual de la semana anterior
      await updateMonthSummary(
        activeEntry.week.year,
        activeEntry.week.month,
        userId
      )
    }

    // Con overtime el monto depende de las demás horas de la semana o del día
    await recalculateCompanyAmounts(userId, company, [dateKey])
    updatedEntry = await prisma.timeEntry.findUniqueOrThrow({ where: { id: activeEntry.id } })

    // Actualizar totales de la semana (actual o nueva)
    const weekTotals = await updateWeekTotals(correctWeek.id, userId)

    // Actualizar resumen mensual
    const monthTotals = await updateMonthSummary(
      correctWeek.year,
      correctWeek.month,
      userId
    )

    return NextResponse.json({
      success: true,
      data: {
        entry: updatedEntry,
        weekTotals,
        monthTotals,
        message: 'Timer detenido'
      }
    })
  } catch (error) {
    console.error('Error stopping timer:', error)
    return NextResponse.json(
      { success: false, error: 'Error al detener el timer' },
      { status: 500 }
    )
  }
}

// GET - Obtener estado actual del timer
export async function GET() {
  try {
    const authResult = await validateSession()
    if (!authResult.success) {
      return authResult.response
    }

    const userId = authResult.user.id
    // Asegura que el turno tenga compañía (los creados antes de existir las compañías)
    await getUserCompanies(userId)

    const activeEntry = await prisma.timeEntry.findFirst({
      where: {
        endTime: null,
        userId
      }
    })

    if (activeEntry) {
      const now = new Date()
      const isPaused = activeEntry.pausedAt !== null
      let elapsedSeconds: number

      if (isPaused) {
        elapsedSeconds = activeEntry.accumulatedSeconds
      } else {
        const resumeRef = activeEntry.lastResumeTime ?? activeEntry.startTime
        elapsedSeconds = activeEntry.accumulatedSeconds + Math.floor(
          (now.getTime() - new Date(resumeRef).getTime()) / 1000
        )
      }

      return NextResponse.json({
        success: true,
        data: {
          isRunning: !isPaused,
          isPaused,
          startTime: activeEntry.startTime,
          currentEntryId: activeEntry.id,
          jobNumber: activeEntry.jobNumber,
          vehicle: activeEntry.vehicle,
          observation: activeEntry.observation,
          tripFrom: activeEntry.tripFrom,
          tripTo: activeEntry.tripTo,
          tripMiles: activeEntry.tripMiles,
          tripMinutes: activeEntry.tripMinutes,
          tripRoundTrip: activeEntry.tripRoundTrip,
          tripPhotoCount: activeEntry.tripPhotoCount,
          serviceType: activeEntry.serviceType,
          companyId: activeEntry.companyId,
          accumulatedSeconds: activeEntry.accumulatedSeconds,
          // Para la vista previa al ajustar la hora de inicio
          pausedAt: activeEntry.pausedAt,
          lastResumeTime: activeEntry.lastResumeTime,
          // false = en este turno no se descuenta el break de la compañía
          applyBreak: activeEntry.breakSeconds !== 0,
          elapsedSeconds: Math.max(0, elapsedSeconds),
          lastEndTime: await lastEndTime(userId, activeEntry.id)
        }
      })
    }

    return NextResponse.json({
      success: true,
      data: {
        isRunning: false,
        startTime: null,
        currentEntryId: null,
        elapsedSeconds: 0,
        lastEndTime: await lastEndTime(userId)
      }
    })
  } catch (error) {
    console.error('Error getting timer status:', error)
    return NextResponse.json(
      { success: false, error: 'Error al obtener estado del timer' },
      { status: 500 }
    )
  }
}

// PATCH - Actualizar jobNumber o vehicle del timer en curso
export async function PATCH(request: NextRequest) {
  try {
    const authResult = await validateSession()
    if (!authResult.success) {
      return authResult.response
    }

    const userId = authResult.user.id
    const body = await request.json()
    const { action, companyId } = body

    // Buscar timer activo
    const activeEntry = await prisma.timeEntry.findFirst({
      where: {
        endTime: null,
        userId
      }
    })

    if (!activeEntry) {
      return NextResponse.json(
        { success: false, error: 'No hay timer activo' },
        { status: 400 }
      )
    }

    // Acción de pausar
    if (action === 'pause') {
      if (activeEntry.pausedAt) {
        return NextResponse.json({ success: false, error: 'El timer ya está pausado' }, { status: 400 })
      }
      const now = new Date()
      const resumeRef = activeEntry.lastResumeTime ?? activeEntry.startTime
      const newAccumulated = activeEntry.accumulatedSeconds + Math.floor(
        (now.getTime() - new Date(resumeRef).getTime()) / 1000
      )
      const updated = await prisma.timeEntry.update({
        where: { id: activeEntry.id },
        data: { pausedAt: now, accumulatedSeconds: newAccumulated }
      })
      return NextResponse.json({ success: true, data: { entry: updated, accumulatedSeconds: newAccumulated } })
    }

    // Corregir la hora de inicio del turno en curso (p. ej. se inició tarde)
    if (action === 'setStart') {
      const newStart = parseClientDateTime(String(body.startTime ?? ''))
      const startError = await validateStartTime(userId, newStart, activeEntry.id)
      if (startError) {
        return NextResponse.json({ success: false, error: startError }, { status: 400 })
      }
      // Con pausas: antes de la primera pausa se suma o se quita la diferencia;
      // después, cuenta seguido desde la hora nueva (ver moveShiftStart)
      const moved = moveShiftStart(activeEntry, newStart)
      if (!moved.ok) {
        return NextResponse.json({ success: false, error: 'Estás en pausa: la hora de inicio tiene que ser antes de que empezó la pausa' }, { status: 400 })
      }
      const updated = await prisma.timeEntry.update({
        where: { id: activeEntry.id },
        data: {
          startTime: moved.clock.startTime,
          accumulatedSeconds: moved.clock.accumulatedSeconds,
          lastResumeTime: moved.clock.lastResumeTime,
        }
      })
      return NextResponse.json({
        success: true,
        data: {
          entry: updated,
          startTime: updated.startTime,
          isPaused: updated.pausedAt !== null,
          elapsedSeconds: shiftWorkedSeconds(updated, Date.now()),
          dropsPauses: moved.dropsPauses,
        }
      })
    }

    // Descontar o no el break de la compañía al terminar este turno
    if (action === 'break') {
      if (typeof body.apply !== 'boolean') {
        return NextResponse.json({ success: false, error: 'Datos inválidos' }, { status: 400 })
      }
      const updated = await prisma.timeEntry.update({
        where: { id: activeEntry.id },
        data: { breakSeconds: body.apply ? null : 0 }
      })
      return NextResponse.json({ success: true, data: { entry: updated, applyBreak: body.apply } })
    }

    // Acción de reanudar
    if (action === 'resume') {
      if (!activeEntry.pausedAt) {
        return NextResponse.json({ success: false, error: 'El timer no está pausado' }, { status: 400 })
      }
      const now = new Date()
      const updated = await prisma.timeEntry.update({
        where: { id: activeEntry.id },
        data: { pausedAt: null, lastResumeTime: now }
      })
      return NextResponse.json({ success: true, data: { entry: updated, accumulatedSeconds: activeEntry.accumulatedSeconds } })
    }

    // Actualizar jobNumber, vehicle, observation, serviceType y/o la ruta del viaje
    const texts = parseEntryTexts(body)
    if (!texts.ok) {
      return NextResponse.json({ success: false, error: texts.error }, { status: 400 })
    }
    const trip = parseTripFields(body)
    if (!trip.ok) {
      return NextResponse.json({ success: false, error: trip.error }, { status: 400 })
    }
    const updateData: {
      jobNumber?: string | null; vehicle?: string | null; observation?: string | null; serviceType?: string | null; companyId?: string
    } & TripFieldValues = { ...texts.value, ...trip.value }
    // Mover el turno en curso a otra compañía del usuario: solo a propósito
    // («Mover turno a…» o «Mover este turno a…», que mandan `moveCompany`)
    if (companyId !== undefined) {
      const companies = await getUserCompanies(userId)
      const company = companies.find(c => c.id === companyId) ?? null
      if (!company) {
        return NextResponse.json({ success: false, error: 'Compañía no encontrada' }, { status: 400 })
      }
      if (company.id !== activeEntry.companyId && !movesOnPurpose(body)) {
        const current = companies.find(c => c.id === activeEntry.companyId)
        return NextResponse.json({ success: false, error: runningMoveNotChosen(current?.name) }, { status: 409 })
      }
      if (!company.timerEnabled && company.id !== activeEntry.companyId) {
        return NextResponse.json({ success: false, error: timerOffError(company.name) }, { status: 400 })
      }
      updateData.companyId = company.id
    }
    
    const updatedEntry = await prisma.timeEntry.update({
      where: { id: activeEntry.id },
      data: updateData
    })

    return NextResponse.json({
      success: true,
      data: {
        entry: updatedEntry,
        companyId: updatedEntry.companyId,
        message: 'Entrada actualizada'
      }
    })
  } catch (error) {
    console.error('Error updating timer entry:', error)
    return NextResponse.json(
      { success: false, error: 'Error al actualizar entrada' },
      { status: 500 }
    )
  }
}
