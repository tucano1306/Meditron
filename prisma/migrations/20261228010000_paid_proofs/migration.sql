-- La regla de la foto: un trabajo solo queda cobrado con la foto del reporte de
-- pago que lo respalda. La app crea estas tablas sola si faltan
-- (src/lib/pay-proof-schema.ts) y, una sola vez, pasa a por cobrar lo que
-- estaba cobrado sin foto, con una copia de cómo estaba en "PaidReset".

-- AlterTable
ALTER TABLE "PaymentEntry" ALTER COLUMN "paymentStatus" SET DEFAULT 'pending';

-- CreateTable
CREATE TABLE "PayProof" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "confs" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "mimeType" TEXT NOT NULL,
    "data" BYTEA NOT NULL,
    "size" INTEGER NOT NULL,
    "hash" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "userId" TEXT NOT NULL,
    "jobPaymentId" TEXT,
    "weekPaymentId" TEXT,

    CONSTRAINT "PayProof_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PaidProof" (
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "entryId" TEXT NOT NULL,
    "proofId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,

    CONSTRAINT "PaidProof_pkey" PRIMARY KEY ("entryId","proofId")
);

-- CreateTable
CREATE TABLE "PaidReset" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "rowId" TEXT NOT NULL,
    "before" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "userId" TEXT,

    CONSTRAINT "PaidReset_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PayProof_userId_createdAt_idx" ON "PayProof"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "PayProof_jobPaymentId_idx" ON "PayProof"("jobPaymentId");

-- CreateIndex
CREATE INDEX "PayProof_weekPaymentId_idx" ON "PayProof"("weekPaymentId");

-- CreateIndex
CREATE INDEX "PaidProof_proofId_idx" ON "PaidProof"("proofId");

-- CreateIndex
CREATE INDEX "PaidProof_userId_idx" ON "PaidProof"("userId");

-- CreateIndex
CREATE INDEX "PaidReset_userId_idx" ON "PaidReset"("userId");

-- CreateIndex
CREATE INDEX "PaidReset_kind_rowId_idx" ON "PaidReset"("kind", "rowId");

-- AddForeignKey
ALTER TABLE "PayProof" ADD CONSTRAINT "PayProof_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PayProof" ADD CONSTRAINT "PayProof_jobPaymentId_fkey" FOREIGN KEY ("jobPaymentId") REFERENCES "JobPayment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PayProof" ADD CONSTRAINT "PayProof_weekPaymentId_fkey" FOREIGN KEY ("weekPaymentId") REFERENCES "WeekPayment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PaidProof" ADD CONSTRAINT "PaidProof_entryId_fkey" FOREIGN KEY ("entryId") REFERENCES "PaymentEntry"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PaidProof" ADD CONSTRAINT "PaidProof_proofId_fkey" FOREIGN KEY ("proofId") REFERENCES "PayProof"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PaidProof" ADD CONSTRAINT "PaidProof_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PaidReset" ADD CONSTRAINT "PaidReset_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

