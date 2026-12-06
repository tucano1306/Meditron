-- La salida de un trabajo en curso que todavía no llegaba al guardarlo:
-- «Terminar trabajo» la pone con la hora del teléfono
ALTER TABLE "PaymentEntry" ADD COLUMN "endPending" BOOLEAN NOT NULL DEFAULT false;

-- Trabajos en curso cuya salida todavía no llega
UPDATE "PaymentEntry" SET "endPending" = true
WHERE "completed" = true AND "closedAt" IS NULL AND "endTime" > NOW();
