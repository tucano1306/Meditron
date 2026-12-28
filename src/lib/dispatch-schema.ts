// Las tablas de los trabajos por correo. El despliegue no corre las
// migraciones, así que si la base todavía no las tiene, la app las crea la
// primera vez que las necesita, con el mismo SQL de las migraciones
// 20261225010000_dispatch_jobs, 20261228020000_dispatch_auto_start y
// 20261228030000_dispatch_auto_start_on: solo crea lo que falta (IF NOT EXISTS)
// y no toca las tablas que ya existen ni lo guardado. Solo servidor.

import { Prisma } from '@prisma/client'
import { prisma } from './prisma'

/** Las sentencias de esas migraciones (prisma/migrations), una por una */
export const DISPATCH_TABLES_SQL: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS "DispatchInbox" (
    "id" TEXT NOT NULL,
    "token" TEXT NOT NULL,
    "carPayCompanyId" TEXT,
    "busCompanyId" TEXT,
    "lastMailAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "userId" TEXT NOT NULL,

    CONSTRAINT "DispatchInbox_pkey" PRIMARY KEY ("id")
)`,
  `CREATE TABLE IF NOT EXISTS "UpcomingJob" (
    "id" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "jobNumber" TEXT NOT NULL,
    "serviceType" TEXT,
    "serviceCode" TEXT,
    "pickupAt" TIMESTAMP(3),
    "unit" TEXT,
    "vehicleType" TEXT,
    "car" TEXT,
    "vehicleClass" TEXT,
    "baseRate" DOUBLE PRECISION,
    "totalRate" DOUBLE PRECISION,
    "pax" INTEGER,
    "passenger" TEXT,
    "pickup" TEXT,
    "dropoff" TEXT,
    "stops" JSONB,
    "flight" TEXT,
    "notes" TEXT,
    "message" TEXT,
    "payment" TEXT,
    "status" TEXT NOT NULL DEFAULT 'upcoming',
    "companyPicked" BOOLEAN NOT NULL DEFAULT false,
    "modifiedAt" TIMESTAMP(3),
    "cancelledAt" TIMESTAMP(3),
    "startedAt" TIMESTAMP(3),
    "dismissedAt" TIMESTAMP(3),
    "paymentEntryId" TEXT,
    "timeEntryId" TEXT,
    "receivedAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "userId" TEXT NOT NULL,
    "payCompanyId" TEXT,
    "companyId" TEXT,

    CONSTRAINT "UpcomingJob_pkey" PRIMARY KEY ("id")
)`,
  `CREATE TABLE IF NOT EXISTS "DispatchMail" (
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "outcome" TEXT NOT NULL,
    "jobNumber" TEXT,
    "receivedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "userId" TEXT,

    CONSTRAINT "DispatchMail_pkey" PRIMARY KEY ("id")
)`,
  `CREATE TABLE IF NOT EXISTS "DispatchSync" (
    "id" TEXT NOT NULL,
    "lastRunAt" TIMESTAMP(3),
    "lastOkAt" TIMESTAMP(3),
    "lastError" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DispatchSync_pkey" PRIMARY KEY ("id")
)`,
  // «Comenzar solos a su hora» (también en una base que ya tenía las tablas)
  `ALTER TABLE "DispatchInbox" ADD COLUMN IF NOT EXISTS "autoStartSince" TIMESTAMP(3)`,
  // …y desde que viene encendido: cuándo el chofer lo apagó
  `ALTER TABLE "DispatchInbox" ADD COLUMN IF NOT EXISTS "autoStartOffAt" TIMESTAMP(3)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "DispatchInbox_token_key" ON "DispatchInbox"("token")`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "DispatchInbox_userId_key" ON "DispatchInbox"("userId")`,
  `CREATE INDEX IF NOT EXISTS "UpcomingJob_userId_status_pickupAt_idx" ON "UpcomingJob"("userId", "status", "pickupAt")`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "UpcomingJob_userId_jobNumber_key" ON "UpcomingJob"("userId", "jobNumber")`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "DispatchMail_key_key" ON "DispatchMail"("key")`,
  `CREATE INDEX IF NOT EXISTS "DispatchMail_userId_createdAt_idx" ON "DispatchMail"("userId", "createdAt")`,
  `CREATE INDEX IF NOT EXISTS "DispatchMail_createdAt_idx" ON "DispatchMail"("createdAt")`,
  `DO $$ BEGIN
  ALTER TABLE "DispatchInbox" ADD CONSTRAINT "DispatchInbox_carPayCompanyId_fkey" FOREIGN KEY ("carPayCompanyId") REFERENCES "PayCompany"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$`,
  `DO $$ BEGIN
  ALTER TABLE "DispatchInbox" ADD CONSTRAINT "DispatchInbox_busCompanyId_fkey" FOREIGN KEY ("busCompanyId") REFERENCES "Company"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$`,
  `DO $$ BEGIN
  ALTER TABLE "DispatchInbox" ADD CONSTRAINT "DispatchInbox_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$`,
  `DO $$ BEGIN
  ALTER TABLE "UpcomingJob" ADD CONSTRAINT "UpcomingJob_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$`,
  `DO $$ BEGIN
  ALTER TABLE "UpcomingJob" ADD CONSTRAINT "UpcomingJob_payCompanyId_fkey" FOREIGN KEY ("payCompanyId") REFERENCES "PayCompany"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$`,
  `DO $$ BEGIN
  ALTER TABLE "UpcomingJob" ADD CONSTRAINT "UpcomingJob_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$`,
  `DO $$ BEGIN
  ALTER TABLE "DispatchMail" ADD CONSTRAINT "DispatchMail_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$`,
]

/** Para que dos pedidos a la vez no creen lo mismo al mismo tiempo */
const LOCK_KEY = 2026122501

/** La tabla (o una columna) no existe en la base */
export function isMissingTable(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && (error.code === 'P2021' || error.code === 'P2022')
}

/** Crea lo que falte, todo junto o nada. true: las tablas quedaron listas */
export async function createDispatchTables(): Promise<boolean> {
  try {
    await prisma.$transaction([
      prisma.$executeRawUnsafe(`SELECT pg_advisory_xact_lock(${LOCK_KEY})`),
      ...DISPATCH_TABLES_SQL.map(statement => prisma.$executeRawUnsafe(statement)),
    ])
    console.log('Dispatch tables ready')
    return true
  } catch (error) {
    console.error('Could not create the dispatch tables:', error)
    return false
  }
}

let ready: Promise<boolean> | null = null

/** Como createDispatchTables, una sola vez por servidor (si falla, se intenta en el próximo pedido) */
export function ensureDispatchTables(): Promise<boolean> {
  ready ??= createDispatchTables().then(ok => {
    if (!ok) ready = null
    return ok
  })
  return ready
}

/** Corre `run`; si faltan las tablas, las crea y lo corre otra vez */
export async function withDispatchTables<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run()
  } catch (error) {
    if (!isMissingTable(error) || !await ensureDispatchTables()) throw error
    return run()
  }
}
