-- A qué se dedica cada persona (tipo de trabajo elegido al registrarse)
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "workType" TEXT;
