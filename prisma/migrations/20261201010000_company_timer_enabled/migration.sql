-- Cronómetro opcional por compañía: apagado, las horas se anotan a mano (entrada y salida)
ALTER TABLE "Company" ADD COLUMN IF NOT EXISTS "timerEnabled" BOOLEAN NOT NULL DEFAULT true;
