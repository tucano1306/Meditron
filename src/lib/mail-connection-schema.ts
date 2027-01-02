// La tabla de los correos conectados (Hotmail/Outlook o Gmail que Meditron lee
// directo). El despliegue no corre las migraciones, así que si la base todavía
// no la tiene, la app la crea la primera vez que la necesita, con el mismo SQL
// de la migración 20270102010000_mail_connections: solo crea lo que falta (IF
// NOT EXISTS) y no toca lo que ya existe. Igual que rating-schema.ts. Solo servidor.

import { prisma } from './prisma'
import { isMissingTable } from './dispatch-schema'

/** Las sentencias de prisma/migrations/20270102010000_mail_connections/migration.sql, una por una */
export const MAIL_CONNECTION_TABLES_SQL: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS "MailConnection" (
    "id" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "address" TEXT,
    "refreshToken" TEXT NOT NULL,
    "accessToken" TEXT,
    "accessExpiresAt" TIMESTAMP(3),
    "status" TEXT NOT NULL DEFAULT 'ok',
    "lastError" TEXT,
    "lastErrorCode" TEXT,
    "lastRunAt" TIMESTAMP(3),
    "lastOkAt" TIMESTAMP(3),
    "pendingSince" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "userId" TEXT NOT NULL,

    CONSTRAINT "MailConnection_pkey" PRIMARY KEY ("id")
)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "MailConnection_userId_provider_key" ON "MailConnection"("userId", "provider")`,
  `DO $$ BEGIN
  ALTER TABLE "MailConnection" ADD CONSTRAINT "MailConnection_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$`,
]

/** Para que dos pedidos a la vez no creen lo mismo al mismo tiempo */
const LOCK_KEY = 2027010201

/** Crea lo que falte, todo junto o nada. true: la tabla quedó lista */
export async function createMailConnectionTables(): Promise<boolean> {
  try {
    await prisma.$transaction([
      prisma.$executeRawUnsafe(`SELECT pg_advisory_xact_lock(${LOCK_KEY})`),
      ...MAIL_CONNECTION_TABLES_SQL.map(statement => prisma.$executeRawUnsafe(statement)),
    ])
    console.log('Mail connection tables ready')
    return true
  } catch (error) {
    console.error('Could not create the mail connection tables:', error)
    return false
  }
}

let creating: Promise<boolean> | null = null

/** Como createMailConnectionTables; si varios pedidos la necesitan a la vez, se crea una sola vez */
function ensureMailConnectionTables(): Promise<boolean> {
  creating ??= createMailConnectionTables().finally(() => { creating = null })
  return creating
}

/** Corre `run`; si falta la tabla, la crea y lo intenta otra vez */
export async function withMailConnectionTables<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run()
  } catch (error) {
    if (!isMissingTable(error) || !await ensureMailConnectionTables()) throw error
    return run()
  }
}
