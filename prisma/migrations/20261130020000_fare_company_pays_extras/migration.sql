-- Quién le paga al chofer la propina, gasolina y peajes: la compañía directo (por defecto) o el dueño del vehículo
ALTER TABLE "PayCompany" ADD COLUMN IF NOT EXISTS "fareCompanyPaysExtras" BOOLEAN NOT NULL DEFAULT true;
