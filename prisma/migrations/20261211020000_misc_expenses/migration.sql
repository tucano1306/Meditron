-- Misceláneos del negocio que no son de un trabajo
CREATE TABLE IF NOT EXISTS "MiscExpense" (
    "id" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "amount" DOUBLE PRECISION NOT NULL,
    "note" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "userId" TEXT NOT NULL,

    CONSTRAINT "MiscExpense_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "MiscExpense_userId_date_idx" ON "MiscExpense"("userId", "date");

DO $$ BEGIN
  ALTER TABLE "MiscExpense" ADD CONSTRAINT "MiscExpense_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
