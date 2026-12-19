-- Las tarifas de la compañía además de la hora (la propina que paga según el
-- vehículo) y cuándo se cobró lo que dice el reporte de pago. No cambia ningún
-- monto guardado.
ALTER TABLE "CompanyPayRule" ADD COLUMN IF NOT EXISTS "gratuities" JSONB;
ALTER TABLE "TimeEntry" ADD COLUMN IF NOT EXISTS "collectedAt" TIMESTAMP(3);

-- Valores de partida para las compañías que ya pagan con ese desglose. Se cambian
-- en la configuración de la compañía.
UPDATE "CompanyPayRule" AS rule
SET "gratuities" = '[{"vehicle":"motorcoach","amount":50},{"vehicle":"mini-bus","amount":35}]'::jsonb
FROM "Company" AS company
WHERE rule."companyId" = company."id"
  AND rule."gratuities" IS NULL
  AND rule."hourlyRate" = 30
  AND company."trackPayDetail" = true
  AND company."trackVehicle" = true
  AND company."name" ILIKE 'larry%';
