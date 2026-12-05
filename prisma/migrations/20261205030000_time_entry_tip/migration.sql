-- Propina en cash de un turno Por Hora (aparte del pago por hora)
ALTER TABLE "TimeEntry" ADD COLUMN "tip" DOUBLE PRECISION NOT NULL DEFAULT 0;
