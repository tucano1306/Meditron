-- Parking fijo que paga la compañía por trabajo (opcional)
ALTER TABLE "PayCompany" ADD COLUMN IF NOT EXISTS "parkingAllowance" DOUBLE PRECISION;

-- Gastos personales que no son de un trabajo
CREATE TABLE IF NOT EXISTS "PersonalExpense" (
    "id" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "amount" DOUBLE PRECISION NOT NULL,
    "category" TEXT NOT NULL,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "userId" TEXT NOT NULL,

    CONSTRAINT "PersonalExpense_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "PersonalExpense_userId_date_idx" ON "PersonalExpense"("userId", "date");

DO $$ BEGIN
  ALTER TABLE "PersonalExpense" ADD CONSTRAINT "PersonalExpense_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
