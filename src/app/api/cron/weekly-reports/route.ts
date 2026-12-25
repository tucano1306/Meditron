import { NextRequest, NextResponse } from 'next/server'
import { createHash, timingSafeEqual } from 'node:crypto'
import { prisma } from '@/lib/prisma'
import { getUserCompanies } from '@/lib/company-store'
import { addDaysToKey } from '@/lib/companies'
import { payPeriodOf } from '@/lib/pay-schedule'
import { getSinglePayPeriod } from '@/lib/pay-periods'
import { lastCompletedWeekStart } from '@/lib/weekly-report-email'
import { deliverWeeklyReport, MAX_SENDS_PER_DAY, sendsInLastDay, wasWeekSent } from '@/lib/report-delivery'
import { isEmailConfigured } from '@/lib/mailer'
import { getFloridaDateString } from '@/lib/utils'
import { syncDispatchMailbox } from '@/lib/dispatch-sync'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 60

/** Compara el encabezado con el secreto sin delatar por el tiempo cuántas letras coinciden */
function isAuthorized(header: string | null, secret: string): boolean {
  const digest = (text: string) => createHash('sha256').update(text).digest()
  return timingSafeEqual(digest(header ?? ''), digest(`Bearer ${secret}`))
}

// GET - Envío automático de reportes (Vercel Cron, una vez al día por la mañana).
// Para cada compañía con el envío automático activado manda el reporte del
// periodo de pago (semana, quincena o mes) que acaba de terminar: el día en que
// empieza el periodo nuevo o, si ese día no se pudo (p. ej. el turno seguía en
// curso), al día siguiente. Nunca manda dos veces el mismo periodo ni viejos.
//
// Con la variable CRON_SECRET, Vercel manda "Authorization: Bearer <secreto>" y
// solo esas llamadas se aceptan. Sin ella, repetir la llamada no hace daño: lo
// que ya se envió no se vuelve a enviar.
export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET
  if (secret && !isAuthorized(request.headers.get('authorization'), secret)) {
    return NextResponse.json({ success: false, error: 'No autorizado' }, { status: 401 })
  }
  // De paso, los trabajos que llegaron por correo (por si nadie abrió la app)
  const mailbox = await syncDispatchMailbox().then(result => (result.ran ? (result.ok ? `${result.saved} trabajos` : result.error) : result.reason)).catch(() => 'error')
  if (!isEmailConfigured()) {
    return NextResponse.json({ success: true, sent: 0, skipped: 0, failed: 0, mailbox, note: 'Correo no configurado' })
  }

  const today = getFloridaDateString()
  const totals = { sent: 0, skipped: 0, failed: 0 }

  const owners = await prisma.company.findMany({
    where: { autoSendReport: true, archived: false, reportEmails: { not: null } },
    select: { userId: true },
    distinct: ['userId'],
  })

  for (const { userId } of owners) {
    const user = await prisma.user.findUnique({ where: { id: userId }, select: { email: true, name: true, businessName: true } })
    if (!user) continue
    const companies = (await getUserCompanies(userId)).filter(c => c.autoSendReport && !c.archived && c.reportEmails.length > 0)

    for (const company of companies) {
      const newWeekStart = payPeriodOf(company, today).start
      const weekStart = lastCompletedWeekStart(company, today)
      // Solo el primer o segundo día del periodo nuevo (semana, quincena o mes)
      const onTime = today === newWeekStart || today === addDaysToKey(newWeekStart, 1)
      if (!onTime || await wasWeekSent(company.id, weekStart)) {
        totals.skipped += 1
        continue
      }
      const period = await getSinglePayPeriod(userId, company, weekStart)
      if (period.entries.length === 0 || period.hasRunningEntry || await sendsInLastDay(userId) >= MAX_SENDS_PER_DAY) {
        totals.skipped += 1
        continue
      }
      try {
        await deliverWeeklyReport({ user, company, period, recipients: company.reportEmails, copyMe: true, automatic: true })
        totals.sent += 1
      } catch (error) {
        console.error(`Automatic weekly report failed for company ${company.id}:`, error)
        totals.failed += 1
      }
    }
  }

  return NextResponse.json({ success: true, date: today, ...totals, mailbox })
}
