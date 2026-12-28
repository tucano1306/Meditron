import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { validateSession } from '@/lib/auth-utils'
import { formOf, imagesFromForm } from '@/lib/image-upload'
import { readPayrollSheet } from '@/lib/payroll-reader'
import { saveProof } from '@/lib/pay-proof'
import { manyJobsText, visionError, visionFailure, visionGate } from '@/lib/vision-route'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 60

/** Un reporte trae muchas hojas o un trabajo por foto, y cada una es una lectura */
const MAX_PER_HOUR = 120

// POST - Lee con IA una hoja del reporte de pago (formulario con `image` y
// `companyId`, la compañía del reporte; `oneJob` si es la foto de un trabajo). La app junta las hojas y busca los
// trabajos. La foto de la hoja se guarda (`proofId`): es lo único que deja
// cobrado un trabajo de Por Pago al guardar el reporte. Una versión de antes de
// la app no manda la compañía: se lee igual, sin guardar la foto.
export async function POST(request: NextRequest) {
  try {
    const authResult = await validateSession()
    if (!authResult.success) return authResult.response

    const form = await formOf(request)
    if (!form) return visionError(400, 'No llegó la hoja')
    const images = await imagesFromForm(form, 'image', 1)
    if (!images.ok) return visionError(images.status, images.error)

    const userId = authResult.user.id
    const companyField = form.get('companyId')
    const companyId = typeof companyField === 'string' && companyField && companyField.length <= 64 ? companyField : null
    // La compañía del reporte, de cualquiera de los dos modos, solo si es de la cuenta
    if (companyId) {
      const [pay, hourly] = await Promise.all([
        prisma.payCompany.findFirst({ where: { id: companyId, userId }, select: { id: true } }),
        prisma.company.findFirst({ where: { id: companyId, userId }, select: { id: true } }),
      ])
      if (!pay && !hourly) return visionError(404, 'Compañía no encontrada')
    }

    const blocked = await visionGate(`payroll-read:${userId}`, MAX_PER_HOUR)
    if (blocked) return blocked

    // Una foto del marco de un trabajo (la app nueva lo dice): solo ese trabajo
    const result = await readPayrollSheet(images.value[0], { oneJob: form.get('oneJob') === '1' })
    if (!result.ok) {
      if (result.reason === 'many_jobs') return visionError(422, manyJobsText(result.count))
      return visionFailure(result.reason === 'not_payroll' ? 'not_expected' : result.reason, 'No se ve un reporte de pago con números de trabajo (Conf#) en esta foto.')
    }
    if (!companyId) return NextResponse.json({ success: true, data: result.sheet })
    const proof = await saveProof(userId, { kind: 'report', companyId, image: images.value[0], confs: result.sheet.trips.map(trip => trip.conf) })
    if (!proof.ok) return visionError(proof.status, proof.error)
    return NextResponse.json({ success: true, data: { ...result.sheet, proofId: proof.id } })
  } catch (error) {
    console.error('Error reading payroll sheet:', error)
    return visionError(500, 'No se pudo leer la hoja. Intenta otra vez.')
  }
}
