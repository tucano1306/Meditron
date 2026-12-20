-- Los correos que piden revisar un pago, numerados por compañía, con sus
-- trabajos. Tablas nuevas, no cambia nada de lo guardado.
CREATE TABLE IF NOT EXISTS "ReviewTicket" (
    "id" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "subject" TEXT NOT NULL,
    "recipients" TEXT NOT NULL,
    "missing" DOUBLE PRECISION NOT NULL,
    "sentAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "companyId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,

    CONSTRAINT "ReviewTicket_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "_ReviewTicketToTimeEntry" (
    "A" TEXT NOT NULL,
    "B" TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS "ReviewTicket_userId_idx" ON "ReviewTicket"("userId");
CREATE UNIQUE INDEX IF NOT EXISTS "ReviewTicket_companyId_number_key" ON "ReviewTicket"("companyId", "number");
CREATE UNIQUE INDEX IF NOT EXISTS "_ReviewTicketToTimeEntry_AB_unique" ON "_ReviewTicketToTimeEntry"("A", "B");
CREATE INDEX IF NOT EXISTS "_ReviewTicketToTimeEntry_B_index" ON "_ReviewTicketToTimeEntry"("B");

ALTER TABLE "ReviewTicket" ADD CONSTRAINT "ReviewTicket_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ReviewTicket" ADD CONSTRAINT "ReviewTicket_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "_ReviewTicketToTimeEntry" ADD CONSTRAINT "_ReviewTicketToTimeEntry_A_fkey" FOREIGN KEY ("A") REFERENCES "ReviewTicket"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "_ReviewTicketToTimeEntry" ADD CONSTRAINT "_ReviewTicketToTimeEntry_B_fkey" FOREIGN KEY ("B") REFERENCES "TimeEntry"("id") ON DELETE CASCADE ON UPDATE CASCADE;
