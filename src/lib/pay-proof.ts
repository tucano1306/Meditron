// La foto que respalda lo cobrado (PayProof en el esquema). Regla de seguridad:
// nada queda cobrado sin la foto del reporte de pago. Aquí se guardan las fotos,
// se revisa que sirvan para un cobro (de la cuenta, de su clase y de la
// compañía del trabajo: la foto de una compañía nunca respalda lo de otra) y se
// ata cada trabajo cobrado de Por Pago a su foto. Todo se busca siempre con el
// userId de la sesión. Solo servidor.

import { createHash } from 'node:crypto'
import type { Prisma } from '@prisma/client'
import { prisma } from './prisma'
import type { VisionImage } from './ai-vision'

/** report: hoja del reporte de pago · payment: pago anotado · week: talonario de una semana (Por Hora) */
export type ProofKind = 'report' | 'payment' | 'week'

/** Lo que se dice cuando algo quiere quedar cobrado sin su foto */
export const PAID_NEEDS_PROOF = 'Un trabajo solo queda cobrado con la foto del reporte de pago. Anota el pago con su foto en Cobros.'
/** Una versión de antes de la app no manda la foto: se arregla al cerrarla y abrirla */
export const PROOF_NEEDS_UPDATE = 'Para cobrar hace falta la foto del reporte de pago. Cierra la app, ábrela otra vez y vuelve a intentarlo.'
/** La foto ya no sirve: se borró o es de otra compañía */
export const PROOF_GONE = 'La foto del reporte ya no está guardada. Toma la foto otra vez.'
/** Un reporte leído antes de la regla de la foto (o guardado en el teléfono sin ella) */
export const REPORT_NEEDS_PHOTOS = 'Para cobrar con el reporte hace falta guardar la foto de sus hojas: lee otra vez el reporte de pago.'

/** Espacio para las fotos de respaldo de una cuenta */
export const MAX_PROOF_BYTES_PER_USER = 300 * 1024 * 1024
/** Fotos de un pago anotado o de una semana */
export const MAX_PROOFS_PER_PAYMENT = 4
/** Fotos que se mandan juntas al guardar un reporte (una por trabajo, con la cámara del marco) */
export const MAX_PROOFS_PER_REQUEST = 60
/**
 * Una foto que no respalda nada (se tomó y no se guardó el cobro) se borra a los
 * días: más de lo que dura un reporte a medias en el teléfono (7 días desde la
 * última vez que se tocó)
 */
const UNUSED_DAYS = 30
const DAY_MS = 24 * 60 * 60 * 1000

type Db = Prisma.TransactionClient | typeof prisma

/** Los ids de fotos que llegan en un pedido; null si no son válidos (`[]` si no vino ninguno) */
export function parseProofIds(value: unknown, max = MAX_PROOFS_PER_REQUEST): string[] | null {
  if (value === undefined || value === null) return []
  if (!Array.isArray(value) || value.length > max || !value.every(id => typeof id === 'string' && id.length > 0 && id.length <= 40)) return null
  return [...new Set(value as string[])]
}

/** Borra las fotos viejas que no respaldan nada */
async function removeUnused(userId: string): Promise<void> {
  await prisma.payProof.deleteMany({
    where: { userId, createdAt: { lt: new Date(Date.now() - UNUSED_DAYS * DAY_MS) }, jobPaymentId: null, weekPaymentId: null, paid: { none: {} } },
  })
}

export type SaveProofResult = { ok: true; id: string } | { ok: false; error: string; status: number }

/**
 * Guarda la foto (todavía sin respaldar nada). La misma foto de un reporte otra
 * vez es la misma fila, con los números que se leyeron sumados.
 */
export async function saveProof(
  userId: string,
  input: { kind: ProofKind; companyId: string; image: VisionImage; confs?: readonly string[] },
): Promise<SaveProofResult> {
  const { bytes, mimeType } = input.image
  const hash = createHash('sha256').update(bytes).digest('hex')
  const confs = [...new Set(input.confs ?? [])].slice(0, 200)
  await removeUnused(userId)

  const same = await prisma.payProof.findFirst({
    where: { userId, companyId: input.companyId, kind: input.kind, hash, ...(input.kind === 'report' ? {} : { jobPaymentId: null, weekPaymentId: null }) },
    select: { id: true, confs: true },
  })
  if (same) {
    if (confs.some(conf => !same.confs.includes(conf))) {
      await prisma.payProof.update({ where: { id: same.id }, data: { confs: [...new Set([...same.confs, ...confs])] } })
    }
    return { ok: true, id: same.id }
  }

  const used = await prisma.payProof.aggregate({ where: { userId }, _sum: { size: true } })
  if ((used._sum.size ?? 0) + bytes.length > MAX_PROOF_BYTES_PER_USER) {
    return { ok: false, error: 'Llegaste al espacio máximo de fotos de reportes de pago.', status: 413 }
  }
  const created = await prisma.payProof.create({
    data: { userId, companyId: input.companyId, kind: input.kind, confs, mimeType, data: Buffer.from(bytes), size: bytes.length, hash },
    select: { id: true },
  })
  return { ok: true, id: created.id }
}

export interface UsableProof {
  readonly id: string
  readonly companyId: string
  readonly confs: readonly string[]
  readonly jobPaymentId: string | null
  readonly weekPaymentId: string | null
}

/**
 * Las fotos que se mandan para respaldar un cobro: todas de la cuenta, de esa
 * clase y de esas compañías. null si no vino ninguna o alguna no sirve.
 */
export async function usableProofs(db: Db, userId: string, ids: readonly string[], kind: ProofKind, companyIds: ReadonlySet<string>): Promise<UsableProof[] | null> {
  if (ids.length === 0) return null
  const rows = await db.payProof.findMany({
    where: { id: { in: [...ids] }, userId, kind },
    select: { id: true, companyId: true, confs: true, jobPaymentId: true, weekPaymentId: true },
  })
  if (rows.length !== new Set(ids).size || rows.some(row => !companyIds.has(row.companyId))) return null
  return rows
}

/** Las fotos de una hoja donde sale ese número; si no sale en ninguna (otra hoja, número corregido), todas */
export function proofsForConf(proofs: readonly UsableProof[], conf: string): string[] {
  const found = proofs.filter(proof => proof.confs.includes(conf))
  return (found.length > 0 ? found : proofs).map(proof => proof.id)
}

/** Ata el trabajo cobrado a sus fotos (en la misma transacción que lo cobra) */
export async function linkPaid(tx: Prisma.TransactionClient, userId: string, entryIds: readonly string[], proofIds: readonly string[]): Promise<void> {
  if (entryIds.length === 0) return
  // Nunca se cobra sin foto: si llegara aquí sin ninguna, no se guarda nada
  if (proofIds.length === 0) throw new Error('Paid without a proof')
  await tx.paidProof.createMany({
    data: entryIds.flatMap(entryId => proofIds.map(proofId => ({ entryId, proofId, userId }))),
    skipDuplicates: true,
  })
}

/** Los trabajos volvieron a por cobrar: ya no tienen foto que respalde un cobro */
export async function unlinkPaid(tx: Prisma.TransactionClient, userId: string, entryIds: readonly string[]): Promise<void> {
  if (entryIds.length === 0) return
  await tx.paidProof.deleteMany({ where: { userId, entryId: { in: [...entryIds] } } })
}

/** Una foto de respaldo, sin la imagen */
export interface ProofRef {
  readonly id: string
  readonly kind: ProofKind
  /** Cuándo se tomó (ISO) */
  readonly at: string
}

const kindOf = (value: string): ProofKind => (value === 'payment' || value === 'week' ? value : 'report')
const refOf = (row: { id: string; kind: string; createdAt: Date }): ProofRef => ({ id: row.id, kind: kindOf(row.kind), at: row.createdAt.toISOString() })

/** Las fotos que respaldan cada trabajo cobrado de Por Pago: { [trabajo]: [foto] } */
export async function paidProofsOf(userId: string, entryIds: readonly string[]): Promise<Record<string, ProofRef[]>> {
  const byJob: Record<string, ProofRef[]> = Object.fromEntries(entryIds.map(id => [id, []]))
  if (entryIds.length === 0) return byJob
  const rows = await prisma.paidProof.findMany({
    where: { userId, entryId: { in: [...entryIds] } },
    select: { entryId: true, proof: { select: { id: true, kind: true, createdAt: true } } },
    orderBy: { createdAt: 'asc' },
  })
  for (const row of rows) byJob[row.entryId]?.push(refOf(row.proof))
  return byJob
}

/** Las fotos de un pago anotado o de una semana pagada */
export async function proofsOfPayment(userId: string, where: { jobPaymentId: string } | { weekPaymentId: string }): Promise<ProofRef[]> {
  const rows = await prisma.payProof.findMany({ where: { userId, ...where }, select: { id: true, kind: true, createdAt: true }, orderBy: { createdAt: 'asc' } })
  return rows.map(refOf)
}

/** La imagen de una foto de la cuenta */
export async function proofImage(userId: string, id: string): Promise<{ data: Uint8Array; mimeType: string; size: number } | null> {
  const row = await prisma.payProof.findFirst({ where: { id, userId }, select: { data: true, mimeType: true, size: true } })
  return row ? { data: new Uint8Array(row.data), mimeType: row.mimeType, size: row.size } : null
}
