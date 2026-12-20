import { NextResponse } from 'next/server'
import { entryCardFields } from '@/lib/entry-card'
import { prisma } from '@/lib/prisma'
import { validateSession } from '@/lib/auth-utils'
import { getWeekNumberFromUTCDate, getFloridaDateComponents, getWeekStartEndFromWeekNumber, HOURLY_RATE } from '@/lib/utils'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// GET - Resumen semanal de entradas por hora
export async function GET() {
  try {
    const authResult = await validateSession()
    if (!authResult.success) {
      return authResult.response
    }

    const userId = authResult.user.id
    const userHourlyRate = authResult.user.hourlyRate ?? HOURLY_RATE
    // Usar timestamp real con componentes de Florida (evitar doble conversión)
    const realNow = new Date()
    const floridaComponents = getFloridaDateComponents(realNow)

    // Obtener entradas de los últimos 60 días
    const sixtyDaysAgo = new Date(Date.UTC(floridaComponents.year, floridaComponents.month - 1, floridaComponents.day - 60))

    const entries = await prisma.timeEntry.findMany({
      where: {
        userId,
        endTime: { not: null },
        date: {
          gte: sixtyDaysAgo
        }
      },
      orderBy: {
        date: 'desc'
      }
    })

    // Agrupar entradas por semana usando zona horaria de Florida
    const weeklyMap = new Map<string, {
      weekNumber: number
      year: number
      entries: typeof entries
    }>()

    entries.forEach(entry => {
      // La fecha ya está almacenada como UTC midnight del día correcto
      const entryDate = new Date(entry.date)
      const weekNumber = getWeekNumberFromUTCDate(entryDate)
      const year = entryDate.getUTCFullYear()
      const key = `${year}-${weekNumber}`

      if (!weeklyMap.has(key)) {
        weeklyMap.set(key, {
          weekNumber,
          year,
          entries: []
        })
      }

      weeklyMap.get(key)!.entries.push(entry)
    })

    // Calcular estadísticas por semana
    const weeklySummaries = Array.from(weeklyMap.values()).map(week => {
      const totalJobs = week.entries.length
      const totalDuration = week.entries.reduce((sum, e) => sum + (e.duration || 0), 0)
      const totalHours = totalDuration / 3600
      
      // Calcular monto basado en horas si calculatedAmount no está definido
      const calculatedAmount = week.entries.reduce((sum, e) => {
        if (e.calculatedAmount) return sum + e.calculatedAmount
        // Fallback: calcular basado en duración
        const hours = (e.duration || 0) / 3600
        return sum + (hours * HOURLY_RATE)
      }, 0)
      
      const companyPaidAmount = week.entries.reduce((sum, e) => sum + (e.companyPaid || 0), 0)
      const reviewedJobs = week.entries.filter(e => e.companyPaid != null && e.companyPaid > 0).length
      const difference = companyPaidAmount - calculatedAmount
      const differencePercentage = calculatedAmount > 0 
        ? (difference / calculatedAmount) * 100 
        : 0

      // Usar getWeekStartEndFromWeekNumber para fechas consistentes
      const { start, end } = getWeekStartEndFromWeekNumber(week.weekNumber, week.year)
      
      // Convertir a formato YYYY-MM-DD para evitar problemas de timezone
      const formatDate = (d: Date) => {
        const year = d.getFullYear()
        const month = String(d.getMonth() + 1).padStart(2, '0')
        const day = String(d.getDate()).padStart(2, '0')
        return `${year}-${month}-${day}`
      }

      return {
        weekNumber: week.weekNumber,
        year: week.year,
        startDate: formatDate(start),
        endDate: formatDate(end),
        totalJobs,
        reviewedJobs,
        totalHours,
        calculatedAmount,
        companyPaidAmount,
        difference,
        differencePercentage,
        entries: week.entries.map(e => ({
          id: e.id,
          startTime: e.startTime.toISOString(),
          endTime: e.endTime?.toISOString() ?? null,
          duration: e.duration,
          breakSeconds: e.breakSeconds,
          companyId: e.companyId,
          date: e.date.toISOString(),
          jobNumber: e.jobNumber,
          vehicle: e.vehicle,
          serviceType: e.serviceType,
          observation: e.observation,
          calculatedAmount: e.calculatedAmount,
          paidAmount: e.paidAmount,
          companyPaid: e.companyPaid,
          driveHours: e.driveHours,
          drivePay: e.drivePay,
          gratuity: e.gratuity,
          guaranteePay: e.guaranteePay,
          paidLines: e.paidLines,
          ...entryCardFields(e),
          correctionPending: e.correctionPending,
          correctionNote: e.correctionNote,
          correctionResolved: e.correctionResolved,
          correctionResolvedNote: e.correctionResolvedNote,
          updatedAt: e.updatedAt?.toISOString() ?? null,
          createdAt: e.createdAt?.toISOString() ?? null,
        }))
      }
    })

    // Ordenar por año y semana (más reciente primero)
    weeklySummaries.sort((a, b) => {
      if (a.year !== b.year) return b.year - a.year
      return b.weekNumber - a.weekNumber
    })

    return NextResponse.json({
      success: true,
      data: weeklySummaries,
      hourlyRate: userHourlyRate
    })
  } catch (error) {
    console.error('Error getting weekly summary:', error)
    return NextResponse.json(
      { success: false, error: 'Error al obtener resumen semanal' },
      { status: 500 }
    )
  }
}
