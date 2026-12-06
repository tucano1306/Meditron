-- Los galones del tanque ya viven en "Vehicle" (migración 20261206020000_vehicle)
ALTER TABLE "User" DROP COLUMN "fuelTankGallons";
