// Las tablas de los avisos al teléfono. El despliegue no corre las migraciones,
// así que si la base todavía no las tiene, la app las crea la primera vez que
// las necesita, con el mismo SQL de la migración 20261226010000_push_alerts:
// solo crea lo que falta (IF NOT EXISTS) y no toca lo que ya existe. Igual que
// dispatch-schema.ts. Solo servidor.

import { prisma } from './prisma'
import { isMissingTable } from './dispatch-schema'

/** Las sentencias de prisma/migrations/20261226010000_push_alerts/migration.sql, una por una */
export const PUSH_TABLES_SQL: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS "PushSubscription" (
    "id" TEXT NOT NULL,
    "endpoint" TEXT NOT NULL,
    "p256dh" TEXT NOT NULL,
    "auth" TEXT NOT NULL,
    "lastSentAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "userId" TEXT NOT NULL,

    CONSTRAINT "PushSubscription_pkey" PRIMARY KEY ("id")
)`,
  `CREATE TABLE IF NOT EXISTS "PushKey" (
    "id" TEXT NOT NULL,
    "publicKey" TEXT NOT NULL,
    "privateKey" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PushKey_pkey" PRIMARY KEY ("id")
)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "PushSubscription_endpoint_key" ON "PushSubscription"("endpoint")`,
  `CREATE INDEX IF NOT EXISTS "PushSubscription_userId_idx" ON "PushSubscription"("userId")`,
  `DO $$ BEGIN
  ALTER TABLE "PushSubscription" ADD CONSTRAINT "PushSubscription_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$`,
]

/** Para que dos pedidos a la vez no creen lo mismo al mismo tiempo */
const LOCK_KEY = 2026122601

/** Crea lo que falte, todo junto o nada. true: las tablas quedaron listas */
export async function createPushTables(): Promise<boolean> {
  try {
    await prisma.$transaction([
      prisma.$executeRawUnsafe(`SELECT pg_advisory_xact_lock(${LOCK_KEY})`),
      ...PUSH_TABLES_SQL.map(statement => prisma.$executeRawUnsafe(statement)),
    ])
    console.log('Push tables ready')
    return true
  } catch (error) {
    console.error('Could not create the push tables:', error)
    return false
  }
}

let ready: Promise<boolean> | null = null

/** Como createPushTables, una sola vez por servidor (si falla, se intenta en el próximo pedido) */
function ensurePushTables(): Promise<boolean> {
  ready ??= createPushTables().then(ok => {
    if (!ok) ready = null
    return ok
  })
  return ready
}

/** Corre `run`; si falta una tabla de avisos, la crea y lo intenta otra vez */
export async function withPushTables<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run()
  } catch (error) {
    if (!isMissingTable(error) || !await ensurePushTables()) throw error
    return run()
  }
}
