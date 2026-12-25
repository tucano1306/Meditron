-- Trabajos que llegan por correo (LPC Transportation, Dignitary): la dirección
-- de reenvío de cada usuario, los trabajos próximos, los correos ya leídos y
-- el estado del buzón. Tablas nuevas, no cambia nada de lo guardado.
CREATE TABLE IF NOT EXISTS "DispatchInbox" (
    "id" TEXT NOT NULL,
    "token" TEXT NOT NULL,
    "carPayCompanyId" TEXT,
    "busCompanyId" TEXT,
    "lastMailAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "userId" TEXT NOT NULL,

    CONSTRAINT "DispatchInbox_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "UpcomingJob" (
    "id" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "jobNumber" TEXT NOT NULL,
    "serviceType" TEXT,
    "serviceCode" TEXT,
    "pickupAt" TIMESTAMP(3),
    "unit" TEXT,
    "vehicleType" TEXT,
    "car" TEXT,
    "vehicleClass" TEXT,
    "baseRate" DOUBLE PRECISION,
    "totalRate" DOUBLE PRECISION,
    "pax" INTEGER,
    "passenger" TEXT,
    "pickup" TEXT,
    "dropoff" TEXT,
    "stops" JSONB,
    "flight" TEXT,
    "notes" TEXT,
    "message" TEXT,
    "payment" TEXT,
    "status" TEXT NOT NULL DEFAULT 'upcoming',
    "companyPicked" BOOLEAN NOT NULL DEFAULT false,
    "modifiedAt" TIMESTAMP(3),
    "cancelledAt" TIMESTAMP(3),
    "startedAt" TIMESTAMP(3),
    "dismissedAt" TIMESTAMP(3),
    "paymentEntryId" TEXT,
    "timeEntryId" TEXT,
    "receivedAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "userId" TEXT NOT NULL,
    "payCompanyId" TEXT,
    "companyId" TEXT,

    CONSTRAINT "UpcomingJob_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "DispatchMail" (
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "outcome" TEXT NOT NULL,
    "jobNumber" TEXT,
    "receivedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "userId" TEXT,

    CONSTRAINT "DispatchMail_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "DispatchSync" (
    "id" TEXT NOT NULL,
    "lastRunAt" TIMESTAMP(3),
    "lastOkAt" TIMESTAMP(3),
    "lastError" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DispatchSync_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "DispatchInbox_token_key" ON "DispatchInbox"("token");
CREATE UNIQUE INDEX IF NOT EXISTS "DispatchInbox_userId_key" ON "DispatchInbox"("userId");
CREATE INDEX IF NOT EXISTS "UpcomingJob_userId_status_pickupAt_idx" ON "UpcomingJob"("userId", "status", "pickupAt");
CREATE UNIQUE INDEX IF NOT EXISTS "UpcomingJob_userId_jobNumber_key" ON "UpcomingJob"("userId", "jobNumber");
CREATE UNIQUE INDEX IF NOT EXISTS "DispatchMail_key_key" ON "DispatchMail"("key");
CREATE INDEX IF NOT EXISTS "DispatchMail_userId_createdAt_idx" ON "DispatchMail"("userId", "createdAt");
CREATE INDEX IF NOT EXISTS "DispatchMail_createdAt_idx" ON "DispatchMail"("createdAt");

DO $$ BEGIN
  ALTER TABLE "DispatchInbox" ADD CONSTRAINT "DispatchInbox_carPayCompanyId_fkey" FOREIGN KEY ("carPayCompanyId") REFERENCES "PayCompany"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "DispatchInbox" ADD CONSTRAINT "DispatchInbox_busCompanyId_fkey" FOREIGN KEY ("busCompanyId") REFERENCES "Company"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "DispatchInbox" ADD CONSTRAINT "DispatchInbox_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "UpcomingJob" ADD CONSTRAINT "UpcomingJob_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "UpcomingJob" ADD CONSTRAINT "UpcomingJob_payCompanyId_fkey" FOREIGN KEY ("payCompanyId") REFERENCES "PayCompany"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "UpcomingJob" ADD CONSTRAINT "UpcomingJob_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "DispatchMail" ADD CONSTRAINT "DispatchMail_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
