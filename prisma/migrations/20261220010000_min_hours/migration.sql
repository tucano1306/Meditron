-- Horas que la compañía garantiza en cada trabajo y lo que suma para llegar a
-- ellas. No cambia ningún monto guardado.
ALTER TABLE "CompanyPayRule" ADD COLUMN IF NOT EXISTS "minHours" DOUBLE PRECISION;
ALTER TABLE "TimeEntry" ADD COLUMN IF NOT EXISTS "guaranteePay" DOUBLE PRECISION;

-- Valor de partida para las compañías que ya pagan con ese desglose. Se cambia en
-- la configuración de la compañía.
UPDATE "CompanyPayRule" AS rule
SET "minHours" = 5
FROM "Company" AS company
WHERE rule."companyId" = company."id"
  AND rule."minHours" IS NULL
  AND rule."hourlyRate" = 30
  AND company."trackPayDetail" = true
  AND company."trackVehicle" = true
  AND company."name" ILIKE 'larry%';
