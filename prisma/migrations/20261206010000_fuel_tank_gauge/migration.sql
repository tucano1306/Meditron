-- Tamaño del tanque del vehículo y la aguja de cada recarga a medias
ALTER TABLE "User" ADD COLUMN "fuelTankGallons" DOUBLE PRECISION;
ALTER TABLE "FuelExpense" ADD COLUMN "tankLevel" DOUBLE PRECISION;
