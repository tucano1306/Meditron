-- Envío de trabajos sueltos por correo (a la oficina): a quién se mandan los
-- de cada compañía y cuándo se envió cada trabajo
ALTER TABLE "Company" ADD COLUMN "jobEmails" TEXT;

ALTER TABLE "PayCompany" ADD COLUMN "jobEmails" TEXT;

ALTER TABLE "TimeEntry" ADD COLUMN "emailedAt" TIMESTAMP(3),
ADD COLUMN "emailedTo" TEXT;

ALTER TABLE "PaymentEntry" ADD COLUMN "emailedAt" TIMESTAMP(3),
ADD COLUMN "emailedTo" TEXT;
