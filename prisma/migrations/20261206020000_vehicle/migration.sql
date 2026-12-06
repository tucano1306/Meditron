-- El vehículo del usuario (marca, modelo, año, chapa y galones del tanque)
CREATE TABLE "Vehicle" (
    "id" TEXT NOT NULL,
    "make" TEXT,
    "model" TEXT,
    "year" INTEGER,
    "plate" TEXT,
    "tankGallons" DOUBLE PRECISION,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "userId" TEXT NOT NULL,

    CONSTRAINT "Vehicle_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "Vehicle_userId_key" ON "Vehicle"("userId");

ALTER TABLE "Vehicle" ADD CONSTRAINT "Vehicle_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Los galones del tanque que ya se habían anotado pasan al vehículo
-- (la columna vieja de User se borra en la siguiente migración)
INSERT INTO "Vehicle" ("id", "tankGallons", "updatedAt", "userId")
SELECT 'veh' || md5(random()::text || "id"), "fuelTankGallons", CURRENT_TIMESTAMP, "id"
FROM "User"
WHERE "fuelTankGallons" IS NOT NULL;
