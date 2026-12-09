-- Desde cuándo está off duty: al volver on duty se sabe cuánto descansó
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "offDutySince" TIMESTAMP(3);
