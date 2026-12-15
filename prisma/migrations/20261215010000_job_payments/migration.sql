-- Pagos de la compañía en Por Pago: monto, fecha, método, número y los trabajos que cubren
CREATE TABLE IF NOT EXISTS "JobPayment" (
    "id" TEXT NOT NULL,
    "paidOn" DATE NOT NULL,
    "amount" DOUBLE PRECISION NOT NULL,
    "netAmount" DOUBLE PRECISION,
    "method" TEXT,
    "reference" TEXT,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "userId" TEXT NOT NULL,
    "companyId" TEXT,

    CONSTRAINT "JobPayment_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "PaymentEntry" ADD COLUMN IF NOT EXISTS "jobPaymentId" TEXT;

CREATE INDEX IF NOT EXISTS "JobPayment_userId_paidOn_idx" ON "JobPayment"("userId", "paidOn");
CREATE INDEX IF NOT EXISTS "JobPayment_companyId_idx" ON "JobPayment"("companyId");
CREATE INDEX IF NOT EXISTS "PaymentEntry_jobPaymentId_idx" ON "PaymentEntry"("jobPaymentId");

DO $$ BEGIN
  ALTER TABLE "JobPayment" ADD CONSTRAINT "JobPayment_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "JobPayment" ADD CONSTRAINT "JobPayment_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "PayCompany"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "PaymentEntry" ADD CONSTRAINT "PaymentEntry_jobPaymentId_fkey" FOREIGN KEY ("jobPaymentId") REFERENCES "JobPayment"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
