-- Trip del tablero de cada trabajo de Por Pago (opcional)
ALTER TABLE "PaymentEntry" ADD COLUMN "meterStartMiles" DOUBLE PRECISION;
ALTER TABLE "PaymentEntry" ADD COLUMN "meterStartMpg" DOUBLE PRECISION;
ALTER TABLE "PaymentEntry" ADD COLUMN "meterEndMiles" DOUBLE PRECISION;
ALTER TABLE "PaymentEntry" ADD COLUMN "meterEndMpg" DOUBLE PRECISION;
