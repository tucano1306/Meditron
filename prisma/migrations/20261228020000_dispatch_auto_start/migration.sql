-- «Comenzar solos a su hora»: desde cuándo los próximos de un chofer empiezan
-- solos a la hora de la recogida (null: los comienza él). La app agrega la
-- columna sola si falta (src/lib/dispatch-schema.ts): por eso IF NOT EXISTS.

-- AlterTable
ALTER TABLE "DispatchInbox" ADD COLUMN IF NOT EXISTS "autoStartSince" TIMESTAMP(3);
