-- CreateTable
CREATE TABLE "PassengerRating" (
    "id" TEXT NOT NULL,
    "entryKind" TEXT NOT NULL,
    "entryId" TEXT NOT NULL,
    "passengerKey" TEXT NOT NULL,
    "level" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "userId" TEXT NOT NULL,

    CONSTRAINT "PassengerRating_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DriverProfile" (
    "displayName" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "userId" TEXT NOT NULL,

    CONSTRAINT "DriverProfile_pkey" PRIMARY KEY ("userId")
);

-- CreateIndex
CREATE INDEX "PassengerRating_passengerKey_idx" ON "PassengerRating"("passengerKey");

-- CreateIndex
CREATE UNIQUE INDEX "PassengerRating_userId_entryKind_entryId_key" ON "PassengerRating"("userId", "entryKind", "entryId");

-- AddForeignKey
ALTER TABLE "PassengerRating" ADD CONSTRAINT "PassengerRating_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DriverProfile" ADD CONSTRAINT "DriverProfile_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

