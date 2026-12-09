-- Trip del día opcional por compañía y estado on duty / off duty del usuario
ALTER TABLE "PayCompany" ADD COLUMN IF NOT EXISTS "tripMeter" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "onDutySince" TIMESTAMP(3);
