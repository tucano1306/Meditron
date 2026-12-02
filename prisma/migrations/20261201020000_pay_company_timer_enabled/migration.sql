-- Cronómetro opcional en las compañías de Por Pago: apagado, cada trabajo se anota a mano (hora y pago)
ALTER TABLE "PayCompany" ADD COLUMN IF NOT EXISTS "timerEnabled" BOOLEAN NOT NULL DEFAULT true;
