-- Tus porcentajes de cada caso (chofer de la compañía, dueño del vehículo, chofer de un dueño) guardados por separado
ALTER TABLE "PayCompany" ADD COLUMN IF NOT EXISTS "fareRolePlans" JSONB;
