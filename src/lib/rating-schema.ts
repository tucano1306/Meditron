// Las tablas del rating del pasajero y del nombre del chofer. El despliegue no
// corre las migraciones, así que si la base todavía no las tiene, la app las
// crea la primera vez que las necesita, con el mismo SQL de la migración
// 20261229010000_passenger_ratings: solo crea lo que falta (IF NOT EXISTS) y no
// toca lo que ya existe. Igual que push-schema.ts. Solo servidor.

import { prisma } from './prisma'
import { isMissingTable } from './dispatch-schema'

/** Las sentencias de prisma/migrations/20261229010000_passenger_ratings/migration.sql, una por una */
export const RATING_TABLES_SQL: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS "PassengerRating" (
    "id" TEXT NOT NULL,
    "entryKind" TEXT NOT NULL,
    "entryId" TEXT NOT NULL,
    "passengerKey" TEXT NOT NULL,
    "level" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "userId" TEXT NOT NULL,

    CONSTRAINT "PassengerRating_pkey" PRIMARY KEY ("id")
)`,
  `CREATE TABLE IF NOT EXISTS "DriverProfile" (
    "displayName" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "userId" TEXT NOT NULL,

    CONSTRAINT "DriverProfile_pkey" PRIMARY KEY ("userId")
)`,
  `CREATE INDEX IF NOT EXISTS "PassengerRating_passengerKey_idx" ON "PassengerRating"("passengerKey")`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "PassengerRating_userId_entryKind_entryId_key" ON "PassengerRating"("userId", "entryKind", "entryId")`,
  ...[
    `ALTER TABLE "PassengerRating" ADD CONSTRAINT "PassengerRating_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE`,
    `ALTER TABLE "DriverProfile" ADD CONSTRAINT "DriverProfile_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE`,
  ].map(statement => `DO $$ BEGIN
  ${statement};
EXCEPTION WHEN duplicate_object THEN NULL;
END $$`),
]

/** Para que dos pedidos a la vez no creen lo mismo al mismo tiempo */
const LOCK_KEY = 2026122901

/** Crea lo que falte, todo junto o nada. true: las tablas quedaron listas */
export async function createRatingTables(): Promise<boolean> {
  try {
    await prisma.$transaction([
      prisma.$executeRawUnsafe(`SELECT pg_advisory_xact_lock(${LOCK_KEY})`),
      ...RATING_TABLES_SQL.map(statement => prisma.$executeRawUnsafe(statement)),
    ])
    console.log('Rating tables ready')
    return true
  } catch (error) {
    console.error('Could not create the rating tables:', error)
    return false
  }
}

let creating: Promise<boolean> | null = null

/** Como createRatingTables; si varios pedidos la necesitan a la vez, se crea una sola vez */
function ensureRatingTables(): Promise<boolean> {
  creating ??= createRatingTables().finally(() => { creating = null })
  return creating
}

/** Corre `run`; si falta una tabla del rating, la crea y lo intenta otra vez */
export async function withRatingTables<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run()
  } catch (error) {
    if (!isMissingTable(error) || !await ensureRatingTables()) throw error
    return run()
  }
}
