-- Estado del trabajo: vacío = en curso, con fecha = terminado (el chofer lo cerró)
ALTER TABLE "PaymentEntry" ADD COLUMN "closedAt" TIMESTAMP(3);

-- Los trabajos de antes de ayer ya terminaron; los de ayer y hoy (en Florida)
-- quedan en curso para anotarles la propina, tolls y demás
UPDATE "PaymentEntry"
SET "closedAt" = COALESCE("endTime", "startTime")
WHERE "completed" = true
  AND "date" < (now() AT TIME ZONE 'America/New_York')::date - 1;
