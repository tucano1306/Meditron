-- Compañías que pagan un porcentaje de cada viaje (chofer de la compañía o
-- dueño del vehículo), la tarifa y el pago de cada trabajo, y los tickets de gasolina

-- AlterTable
ALTER TABLE "PayCompany" ADD COLUMN     "driverPlan" JSONB,
ADD COLUMN     "fareHasDriver" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "farePlan" JSONB,
ADD COLUMN     "fareRole" TEXT;

-- CreateTable
CREATE TABLE "JobFare" (
    "id" TEXT NOT NULL,
    "charges" JSONB NOT NULL,
    "chargesTotal" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "expectedPay" DOUBLE PRECISION,
    "expectedDriverPay" DOUBLE PRECISION,
    "byDriver" BOOLEAN NOT NULL DEFAULT false,
    "passenger" TEXT,
    "requirements" TEXT,
    "serviceType" TEXT,
    "account" TEXT,
    "billing" TEXT,
    "collect" BOOLEAN,
    "paidLines" JSONB,
    "paidTotal" DOUBLE PRECISION,
    "reconciledAt" TIMESTAMP(3),
    "driverPaidLines" JSONB,
    "driverPaidTotal" DOUBLE PRECISION,
    "driverReconciledAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "entryId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,

    CONSTRAINT "JobFare_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FuelExpense" (
    "id" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "time" TEXT,
    "station" TEXT,
    "gallons" DOUBLE PRECISION,
    "pricePerGallon" DOUBLE PRECISION,
    "total" DOUBLE PRECISION NOT NULL,
    "fuelType" TEXT,
    "note" TEXT,
    "receipt" BYTEA,
    "receiptMime" TEXT,
    "receiptSize" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "userId" TEXT NOT NULL,

    CONSTRAINT "FuelExpense_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "JobFare_entryId_key" ON "JobFare"("entryId");

-- CreateIndex
CREATE INDEX "JobFare_userId_idx" ON "JobFare"("userId");

-- CreateIndex
CREATE INDEX "FuelExpense_userId_date_idx" ON "FuelExpense"("userId", "date");

-- CreateIndex
CREATE INDEX "PaymentEntry_companyId_jobNumber_idx" ON "PaymentEntry"("companyId", "jobNumber");

-- AddForeignKey
ALTER TABLE "JobFare" ADD CONSTRAINT "JobFare_entryId_fkey" FOREIGN KEY ("entryId") REFERENCES "PaymentEntry"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JobFare" ADD CONSTRAINT "JobFare_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FuelExpense" ADD CONSTRAINT "FuelExpense_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
