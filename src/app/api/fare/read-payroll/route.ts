import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { validateSession } from '@/lib/auth-utils'
import { formOf, imagesFromForm } from '@/lib/image-upload'
import { readPayrollReport } from '@/lib/fare-reader'
import { canHaveDriver, fareCompanyOf } from '@/lib/fare-jobs'
import { jobInclude, serializeJob } from '@/lib/payment-store'
import { FARE_LIMITS, fareSettingsProblem, isPayrollTarget, learnPlan } from '@/lib/fare-share'
import type { PaymentJob } from '@/lib/payment-jobs'
import { manyJobsText, visionError, visionFailure, visionGate } from '@/lib/vision-route'
import { saveProof } from '@/lib/pay-proof'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 60

/** Cada trabajo es una foto (y una lectura) */
const MAX_PER_HOUR = 90

// POST - Lee las fotos del reporte de pago de una compañía de % y busca cada
// trabajo por su número. Formulario con `companyId`, `target` (me | driver) e
// `images` (y `oneJob` si la foto es de un trabajo). El usuario revisa y luego aplica el pago. Del reporte de tu pago se
// guardan las fotos (`proofIds`): son lo que lo deja cobrado al aplicarlo.
export async function POST(request: NextRequest) {
  try {
    const authResult = await validateSession()
    if (!authResult.success) return authResult.response
    const userId = authResult.user.id

    const form = await formOf(request)
    if (!form) return visionError(400, 'No llegó el reporte')
    const company = await fareCompanyOf(userId, form.get('companyId'))
    if (!company) return visionError(404, 'Elige una compañía que paga un % de cada viaje')
    const target = form.get('target') ?? 'me'
    if (!isPayrollTarget(target)) return visionError(400, 'Elige de quién es el reporte')
    if (target === 'driver' && !canHaveDriver(company.settings)) return visionError(400, 'Esta compañía no tiene chofer tuyo')
    const images = await imagesFromForm(form, 'images', FARE_LIMITS.images)
    if (!images.ok) return visionError(images.status, images.error)

    const blocked = await visionGate(`fare-read:${userId}`, MAX_PER_HOUR)
    if (blocked) return blocked

    // Una foto del marco de un trabajo (la app nueva lo dice): solo ese trabajo
    const oneJob = form.get('oneJob') === '1'
    const result = await readPayrollReport(images.value, { oneJob })
    if (!result.ok) {
      if (result.reason === 'many_jobs') return visionError(422, manyJobsText(result.count))
      return visionFailure(result.reason === 'not_payroll' ? 'not_expected' : result.reason, 'No se ve un reporte de pago con números de trabajo (Conf#) en esta foto.')
    }

    const confs = result.blocks.map(block => block.conf)
    const proofIds: string[] = []
    if (target === 'me') {
      for (const image of images.value) {
        const proof = await saveProof(userId, { kind: 'report', companyId: company.row.id, image, confs })
        if (!proof.ok) return visionError(proof.status, proof.error)
        proofIds.push(proof.id)
      }
    }
    const rows = await prisma.paymentEntry.findMany({
      where: { userId, companyId: company.row.id, completed: true, jobNumber: { in: confs } },
      include: jobInclude,
      orderBy: { createdAt: 'asc' },
    })
    const byNumber = new Map<string, PaymentJob>()
    for (const row of rows) if (row.jobNumber && !byNumber.has(row.jobNumber)) byNumber.set(row.jobNumber, serializeJob(row))

    // Porcentajes del reporte frente a los guardados (solo de los trabajos que cuadran)
    const key = target === 'me' ? 'plan' : 'driverPlan'
    const learned = learnPlan(company.settings[key], result.blocks.filter(block => block.consistent).map(block => block.lines))
    // No se proponen porcentajes que no cuadran con los otros (se calcularía mal)
    const fits = !fareSettingsProblem({ ...company.settings, [key]: learned.plan })

    return NextResponse.json({
      success: true,
      data: {
        target,
        items: result.blocks.map(block => ({ ...block, job: byNumber.get(block.conf) ?? null })),
        unread: result.unread,
        planChanges: fits ? learned.changes : [],
        proofIds,
      },
    })
  } catch (error) {
    console.error('Error reading payroll report:', error)
    return visionError(500, 'No se pudo leer el reporte. Intenta otra vez.')
  }
}
