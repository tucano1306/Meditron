-- «Comenzar solos a su hora» viene encendido: se guarda cuándo el chofer lo
-- apagó (null: encendido). La app agrega la columna sola si falta
-- (src/lib/dispatch-schema.ts): por eso IF NOT EXISTS.

-- AlterTable
ALTER TABLE "DispatchInbox" ADD COLUMN IF NOT EXISTS "autoStartOffAt" TIMESTAMP(3);
