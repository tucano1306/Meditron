-- Gasolina por trabajo (de tanque lleno a tanque lleno)

-- Cada ticket dice si se llenó el tanque; los de antes se toman como llenos
ALTER TABLE "FuelExpense" ADD COLUMN "fullTank" BOOLEAN NOT NULL DEFAULT true;

-- Qué compañías usan el vehículo del usuario. Por Pago: todas. Por Hora: las
-- que ya registran la ruta del viaje (manejar es parte del trabajo)
ALTER TABLE "PayCompany" ADD COLUMN "usesVehicle" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "Company" ADD COLUMN "usesVehicle" BOOLEAN NOT NULL DEFAULT false;
UPDATE "Company" SET "usesVehicle" = "trackTrip";
