-- Trip del tablero por jornada (opcional)
CREATE TABLE "DayMeter" (
    "id" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "startMiles" DOUBLE PRECISION,
    "startMpg" DOUBLE PRECISION,
    "endMiles" DOUBLE PRECISION,
    "endMpg" DOUBLE PRECISION,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "userId" TEXT NOT NULL,

    CONSTRAINT "DayMeter_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "DayMeter_userId_date_key" ON "DayMeter"("userId", "date");

ALTER TABLE "DayMeter" ADD CONSTRAINT "DayMeter_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
