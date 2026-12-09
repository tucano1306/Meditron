-- Pausa del on duty: el reloj se para (p. ej. en casa entre dos trabajos)
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "dutyPausedAt" TIMESTAMP(3);
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "dutyPausedSeconds" INTEGER NOT NULL DEFAULT 0;
