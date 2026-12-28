'use client'

import { sendImages, sendJson, type ApiResult } from '../fare/shared'
import { SHEET_PHOTO_SIDE } from '../payroll/sheet-photos'

// Las fotos que respaldan lo cobrado (el reporte de pago, el depósito o el
// talonario). Regla de seguridad: sin ellas nada queda cobrado. Se suben antes
// de guardar el pago y se ven en lo cobrado.

/** payment: pago anotado de Por Pago · week: semana de Por Hora · report: el reporte escrito a mano */
export type ProofUploadKind = 'payment' | 'week' | 'report'

export interface ProofPhoto {
  readonly id: string
  /** Cuándo se tomó (ISO) */
  readonly at: string
}

/** Fotos de un pago o de una semana */
export const MAX_PAYMENT_PHOTOS = 4

const URL = '/api/pay-proofs'

export const proofSrc = (id: string) => `${URL}/${encodeURIComponent(id)}`

function uploadProof(file: File, kind: ProofUploadKind, companyId: string): Promise<ApiResult<{ id: string }>> {
  return sendImages<{ id: string }>(URL, 'image', [file], { kind, companyId }, SHEET_PHOTO_SIDE)
}

/**
 * Sube las fotos y da sus ids. `uploaded` recuerda las ya subidas: si después
 * falla el pago y se intenta otra vez, no se suben dos veces.
 */
export async function uploadProofs(files: readonly File[], kind: ProofUploadKind, companyId: string, uploaded: Map<File, string>): Promise<ApiResult<string[]>> {
  for (const file of files) {
    if (uploaded.has(file)) continue
    const result = await uploadProof(file, kind, companyId)
    if (!result.ok) return result
    uploaded.set(file, result.data.id)
  }
  return { ok: true, data: files.map(file => uploaded.get(file) ?? '') }
}

/** Las fotos que respaldan cada trabajo cobrado: { [trabajo]: [foto] } */
export function jobProofs(jobIds: readonly string[]): Promise<ApiResult<Record<string, ProofPhoto[]>>> {
  return sendJson<Record<string, ProofPhoto[]>>(`${URL}?jobIds=${jobIds.map(encodeURIComponent).join(',')}`, 'GET')
}

/** Las fotos del talonario de una semana pagada (Por Hora) */
export function weekProofs(weekPaymentId: string): Promise<ApiResult<ProofPhoto[]>> {
  return sendJson<ProofPhoto[]>(`${URL}?weekPaymentId=${encodeURIComponent(weekPaymentId)}`, 'GET')
}
