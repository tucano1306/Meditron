// Las tablas de la regla de la foto (un trabajo solo queda cobrado con la foto
// del reporte de pago que lo respalda). El despliegue no corre las migraciones:
// la primera vez que la app atiende un pedido las crea con el mismo SQL de la
// migración 20261228010000_paid_proofs (solo lo que falta, IF NOT EXISTS) y, una
// sola vez para toda la base, pasa a por cobrar lo que estaba cobrado sin foto
// (paid-reset.ts). Todo junto o nada, con un candado para que dos servidores no
// lo hagan a la vez. Solo servidor.

import { prisma } from './prisma'
import { RESET_ID, resetPaidOnce } from './paid-reset'

/** Las sentencias de prisma/migrations/20261228010000_paid_proofs/migration.sql (sin el default, que va en el paso de una sola vez) */
export const PROOF_TABLES_SQL: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS "PayProof" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "confs" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "mimeType" TEXT NOT NULL,
    "data" BYTEA NOT NULL,
    "size" INTEGER NOT NULL,
    "hash" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "userId" TEXT NOT NULL,
    "jobPaymentId" TEXT,
    "weekPaymentId" TEXT,

    CONSTRAINT "PayProof_pkey" PRIMARY KEY ("id")
)`,
  `CREATE TABLE IF NOT EXISTS "PaidProof" (
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "entryId" TEXT NOT NULL,
    "proofId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,

    CONSTRAINT "PaidProof_pkey" PRIMARY KEY ("entryId","proofId")
)`,
  `CREATE TABLE IF NOT EXISTS "PaidReset" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "rowId" TEXT NOT NULL,
    "before" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "userId" TEXT,

    CONSTRAINT "PaidReset_pkey" PRIMARY KEY ("id")
)`,
  `CREATE INDEX IF NOT EXISTS "PayProof_userId_createdAt_idx" ON "PayProof"("userId", "createdAt")`,
  `CREATE INDEX IF NOT EXISTS "PayProof_jobPaymentId_idx" ON "PayProof"("jobPaymentId")`,
  `CREATE INDEX IF NOT EXISTS "PayProof_weekPaymentId_idx" ON "PayProof"("weekPaymentId")`,
  `CREATE INDEX IF NOT EXISTS "PaidProof_proofId_idx" ON "PaidProof"("proofId")`,
  `CREATE INDEX IF NOT EXISTS "PaidProof_userId_idx" ON "PaidProof"("userId")`,
  `CREATE INDEX IF NOT EXISTS "PaidReset_userId_idx" ON "PaidReset"("userId")`,
  `CREATE INDEX IF NOT EXISTS "PaidReset_kind_rowId_idx" ON "PaidReset"("kind", "rowId")`,
  ...[
    `ALTER TABLE "PayProof" ADD CONSTRAINT "PayProof_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE`,
    `ALTER TABLE "PayProof" ADD CONSTRAINT "PayProof_jobPaymentId_fkey" FOREIGN KEY ("jobPaymentId") REFERENCES "JobPayment"("id") ON DELETE CASCADE ON UPDATE CASCADE`,
    `ALTER TABLE "PayProof" ADD CONSTRAINT "PayProof_weekPaymentId_fkey" FOREIGN KEY ("weekPaymentId") REFERENCES "WeekPayment"("id") ON DELETE CASCADE ON UPDATE CASCADE`,
    `ALTER TABLE "PaidProof" ADD CONSTRAINT "PaidProof_entryId_fkey" FOREIGN KEY ("entryId") REFERENCES "PaymentEntry"("id") ON DELETE CASCADE ON UPDATE CASCADE`,
    `ALTER TABLE "PaidProof" ADD CONSTRAINT "PaidProof_proofId_fkey" FOREIGN KEY ("proofId") REFERENCES "PayProof"("id") ON DELETE CASCADE ON UPDATE CASCADE`,
    `ALTER TABLE "PaidProof" ADD CONSTRAINT "PaidProof_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE`,
    `ALTER TABLE "PaidReset" ADD CONSTRAINT "PaidReset_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE`,
  ].map(statement => `DO $$ BEGIN
  ${statement};
EXCEPTION WHEN duplicate_object THEN NULL;
END $$`),
]

/** Para que dos servidores a la vez no creen lo mismo ni pasen lo cobrado dos veces */
const LOCK_KEY = 2026122801

/** Ya está todo: las tablas y la marca de que lo cobrado sin foto ya pasó a por cobrar (sin candados) */
async function alreadyReady(): Promise<boolean> {
  const [state] = await prisma.$queryRaw<{ ready: boolean }[]>`
    SELECT (to_regclass('"PayProof"') IS NOT NULL AND to_regclass('"PaidProof"') IS NOT NULL AND to_regclass('"PaidReset"') IS NOT NULL) AS ready`
  if (!state?.ready) return false
  return (await prisma.paidReset.findFirst({ where: { kind: 'done', rowId: RESET_ID }, select: { id: true } })) !== null
}

/** Crea lo que falte y, si nunca se hizo, pasa a por cobrar lo cobrado sin foto. true: listo */
export async function preparePaidRule(): Promise<boolean> {
  try {
    if (await alreadyReady()) return true
    const counts = await prisma.$transaction(async tx => {
      // Sin quedarse esperando detrás de otro pedido largo: se intenta en el próximo
      await tx.$executeRawUnsafe(`SET LOCAL lock_timeout = '15s'`)
      await tx.$executeRawUnsafe(`SELECT pg_advisory_xact_lock(${LOCK_KEY})`)
      for (const statement of PROOF_TABLES_SQL) await tx.$executeRawUnsafe(statement)
      const done = await tx.paidReset.findFirst({ where: { kind: 'done', rowId: RESET_ID }, select: { id: true } })
      return done ? null : resetPaidOnce(tx)
    }, { maxWait: 20_000, timeout: 120_000 })
    if (counts) console.log('Paid rule ready, moved back to unpaid:', counts)
    return true
  } catch (error) {
    console.error('Could not prepare the paid rule:', error)
    return false
  }
}

let ready: Promise<boolean> | null = null
let failedAt = 0
/** Tras un fallo, cuánto esperar antes de intentarlo otra vez */
const RETRY_MS = 60_000

/** Como preparePaidRule, una sola vez por servidor (si falla, se intenta de nuevo al minuto) */
export function ensurePaidRule(): Promise<boolean> {
  if (!ready && Date.now() - failedAt < RETRY_MS) return Promise.resolve(false)
  ready ??= preparePaidRule().then(ok => {
    if (!ok) {
      ready = null
      failedAt = Date.now()
    }
    return ok
  })
  return ready
}
