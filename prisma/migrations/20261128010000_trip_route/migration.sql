-- AlterTable
ALTER TABLE "Company" ADD COLUMN     "trackTrip" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "TimeEntry" ADD COLUMN     "tripFrom" TEXT,
ADD COLUMN     "tripMiles" DOUBLE PRECISION,
ADD COLUMN     "tripMinutes" INTEGER,
ADD COLUMN     "tripPhotoCount" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "tripTo" TEXT;

-- CreateTable
CREATE TABLE "TripPhoto" (
    "id" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "data" BYTEA NOT NULL,
    "size" INTEGER NOT NULL,
    "width" INTEGER,
    "height" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "entryId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,

    CONSTRAINT "TripPhoto_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "TripPhoto_entryId_idx" ON "TripPhoto"("entryId");

-- CreateIndex
CREATE INDEX "TripPhoto_userId_idx" ON "TripPhoto"("userId");

-- AddForeignKey
ALTER TABLE "TripPhoto" ADD CONSTRAINT "TripPhoto_entryId_fkey" FOREIGN KEY ("entryId") REFERENCES "TimeEntry"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TripPhoto" ADD CONSTRAINT "TripPhoto_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
