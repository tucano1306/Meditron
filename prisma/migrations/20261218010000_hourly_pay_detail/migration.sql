-- Por Hora: driving time y propina que paga la compañía, y lo que pagó de cada
-- parte según su reporte. Nada de lo guardado cambia de valor.
ALTER TABLE "TimeEntry" ADD COLUMN IF NOT EXISTS "driveHours" DOUBLE PRECISION NOT NULL DEFAULT 0;
ALTER TABLE "TimeEntry" ADD COLUMN IF NOT EXISTS "drivePay" DOUBLE PRECISION NOT NULL DEFAULT 0;
ALTER TABLE "TimeEntry" ADD COLUMN IF NOT EXISTS "gratuity" DOUBLE PRECISION NOT NULL DEFAULT 0;
ALTER TABLE "TimeEntry" ADD COLUMN IF NOT EXISTS "paidLines" JSONB;
ALTER TABLE "TimeEntry" ADD COLUMN IF NOT EXISTS "reconciledAt" TIMESTAMP(3);

ALTER TABLE "Company" ADD COLUMN IF NOT EXISTS "trackPayDetail" BOOLEAN NOT NULL DEFAULT false;

-- Las compañías que ya anotan el número y lo pagado de cada trabajo son las que
-- mandan un reporte por trabajo: se ven desglosadas desde ya
UPDATE "Company" SET "trackPayDetail" = true WHERE "trackJobNumber" = true AND "trackCompanyPaid" = true;
