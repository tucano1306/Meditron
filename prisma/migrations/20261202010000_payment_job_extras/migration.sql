-- Gastos del viaje que la compañía devuelve aparte del pago: tolls, parking y misceláneos
ALTER TABLE "PaymentEntry" ADD COLUMN IF NOT EXISTS "tolls" DOUBLE PRECISION NOT NULL DEFAULT 0;
ALTER TABLE "PaymentEntry" ADD COLUMN IF NOT EXISTS "parking" DOUBLE PRECISION NOT NULL DEFAULT 0;
ALTER TABLE "PaymentEntry" ADD COLUMN IF NOT EXISTS "misc" DOUBLE PRECISION NOT NULL DEFAULT 0;
