-- Varios vehículos por cuenta: cuál está en uso desde cuándo (VehicleUse) y a
-- qué vehículo se le echó cada ticket. Cada vehículo lleva sus propios tanques.

-- Ya no es uno por cuenta
DROP INDEX "Vehicle_userId_key";
CREATE INDEX "Vehicle_userId_idx" ON "Vehicle"("userId");

ALTER TABLE "Vehicle" ADD COLUMN "archived" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "VehicleUse" (
    "id" TEXT NOT NULL,
    "from" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "vehicleId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,

    CONSTRAINT "VehicleUse_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "VehicleUse_userId_from_idx" ON "VehicleUse"("userId", "from");

ALTER TABLE "VehicleUse" ADD CONSTRAINT "VehicleUse_vehicleId_fkey" FOREIGN KEY ("vehicleId") REFERENCES "Vehicle"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "VehicleUse" ADD CONSTRAINT "VehicleUse_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "FuelExpense" ADD COLUMN "vehicleId" TEXT;
CREATE INDEX "FuelExpense_vehicleId_idx" ON "FuelExpense"("vehicleId");
ALTER TABLE "FuelExpense" ADD CONSTRAINT "FuelExpense_vehicleId_fkey" FOREIGN KEY ("vehicleId") REFERENCES "Vehicle"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- El vehículo que cada uno ya tenía está en uso desde siempre: sus trabajos y tanques no cambian
INSERT INTO "VehicleUse" ("id", "from", "vehicleId", "userId")
SELECT 'use' || "id", TIMESTAMP '1970-01-01 00:00:00', "id", "userId"
FROM "Vehicle";

-- Los tickets que ya había son de ese vehículo
UPDATE "FuelExpense" AS f
SET "vehicleId" = v."id"
FROM "Vehicle" AS v
WHERE v."userId" = f."userId";
