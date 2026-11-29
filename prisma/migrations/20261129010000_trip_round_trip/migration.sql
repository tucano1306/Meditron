-- El viaje vuelve a la recogida: las millas y el tiempo guardados son de ida y vuelta
ALTER TABLE "TimeEntry" ADD COLUMN "tripRoundTrip" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "PaymentEntry" ADD COLUMN "tripRoundTrip" BOOLEAN NOT NULL DEFAULT false;
