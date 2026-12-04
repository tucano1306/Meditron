-- Frecuencia de pago (semanal, quincenal o mensual) por versiones
ALTER TABLE "Company" ADD COLUMN "paySchedules" JSONB;
ALTER TABLE "PayCompany" ADD COLUMN "paySchedules" JSONB;
