-- AlterTable
ALTER TABLE "PayCompany" ADD COLUMN     "trackTrip" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "PaymentEntry" ADD COLUMN     "tripFrom" TEXT,
ADD COLUMN     "tripMiles" DOUBLE PRECISION,
ADD COLUMN     "tripMinutes" INTEGER,
ADD COLUMN     "tripPhotoCount" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "tripTo" TEXT;

-- AlterTable
ALTER TABLE "TripPhoto" ADD COLUMN     "paymentEntryId" TEXT,
ALTER COLUMN "entryId" DROP NOT NULL;

-- CreateIndex
CREATE INDEX "TripPhoto_paymentEntryId_idx" ON "TripPhoto"("paymentEntryId");

-- AddForeignKey
ALTER TABLE "TripPhoto" ADD CONSTRAINT "TripPhoto_paymentEntryId_fkey" FOREIGN KEY ("paymentEntryId") REFERENCES "PaymentEntry"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Cada captura es de un solo trabajo: Por Hora o Por Pago
ALTER TABLE "TripPhoto" ADD CONSTRAINT "TripPhoto_one_owner_check" CHECK (("entryId" IS NULL) <> ("paymentEntryId" IS NULL));
