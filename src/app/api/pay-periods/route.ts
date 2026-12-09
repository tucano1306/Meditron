import { NextRequest, NextResponse } from 'next/server'
import { validateSession } from '@/lib/auth-utils'
import { getUserCompany } from '@/lib/company-store'
import { getPayPeriods, getSinglePayPeriod } from '@/lib/pay-periods'
import { pagePeriods, parsePeriodPageRequest } from '@/lib/pay-period-page'
import { isDateKey } from '@/lib/input'
import { getFloridaDateString } from '@/lib/utils'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// GET - Semanas de pago de una compañía (?companyId=) con su desglose de pago.
// ?limit= las da por páginas (?cursor=, ?filter=); ?from= (YYYY-MM-DD) solo
// desde ese periodo. Sin ellos, todas como antes.
export async function GET(request: NextRequest) {
  try {
    const authResult = await validateSession()
    if (!authResult.success) {
      return authResult.response
    }

    const userId = authResult.user.id
    const params = new URL(request.url).searchParams
    const company = await getUserCompany(userId, params.get('companyId'))
    if (!company) {
      return NextResponse.json({ success: false, error: 'Compañía no encontrada' }, { status: 404 })
    }

    const today = getFloridaDateString()
    const page = parsePeriodPageRequest(params)
    if (page) {
      const periods = await getPayPeriods(userId, company)
      return NextResponse.json({
        success: true,
        data: { company, ...pagePeriods(periods, page, today) },
      })
    }

    const from = params.get('from')
    const [periods, current] = await Promise.all([
      getPayPeriods(userId, company, isDateKey(from) ? { from } : {}),
      getSinglePayPeriod(userId, company, today),
    ])

    return NextResponse.json({
      success: true,
      data: { company, current, periods },
    })
  } catch (error) {
    console.error('Error getting pay periods:', error)
    return NextResponse.json(
      { success: false, error: 'Error al obtener las semanas de pago' },
      { status: 500 }
    )
  }
}
