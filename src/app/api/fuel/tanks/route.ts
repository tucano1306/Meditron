import { NextRequest, NextResponse } from 'next/server'
import { validateSession } from '@/lib/auth-utils'
import { getFloridaDateString } from '@/lib/utils'
import { isDateKey } from '@/lib/input'
import { fuelRange, isFuelPeriod, withTipsFrom } from '@/lib/fuel'
import { fuelOfJob, tankInfo, tanksBetween, vehicleSources } from '@/lib/fuel-tank-store'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const ID = /^[a-z0-9]{10,40}$/i

// GET - Gasolina por trabajo, de tanque lleno a tanque lleno:
//   ?period=day|week|month&date=YYYY-MM-DD → los tanques con trabajos en ese
//     periodo (enteros; también el actual si llega a hoy y los sin trabajos que
//     se cerraron en él), sus fechas y qué compañías usan el vehículo
//   ?kind=payment|hourly&job=<id> → la gasolina de un trabajo
//   ?tips=without → lo ganado sin la propina cash
export async function GET(request: NextRequest) {
  try {
    const authResult = await validateSession()
    if (!authResult.success) return authResult.response
    const userId = authResult.user.id
    const params = new URL(request.url).searchParams
    const withTips = withTipsFrom(params)

    const job = params.get('job')
    if (job !== null) {
      const kind = params.get('kind')
      if ((kind !== 'payment' && kind !== 'hourly') || !ID.test(job)) {
        return NextResponse.json({ success: false, error: 'Trabajo inválido' }, { status: 400 })
      }
      return NextResponse.json({ success: true, data: await fuelOfJob(userId, kind, job, withTips) })
    }

    const today = getFloridaDateString()
    const askedPeriod = params.get('period')
    const askedDate = params.get('date')
    const period = isFuelPeriod(askedPeriod) ? askedPeriod : 'month'
    const date = isDateKey(askedDate) && askedDate <= today ? askedDate : today
    const { start, end } = fuelRange(period, date)
    const [tanks, sources, tank] = await Promise.all([tanksBetween(userId, start, end, withTips), vehicleSources(userId), tankInfo(userId)])
    return NextResponse.json({ success: true, data: { ...tanks, sources, tank, start, end } })
  } catch (error) {
    console.error('Error computing fuel per job:', error)
    return NextResponse.json({ success: false, error: 'Error al calcular la gasolina por trabajo' }, { status: 500 })
  }
}
