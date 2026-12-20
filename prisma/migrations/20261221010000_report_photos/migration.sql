-- La foto de la hoja del reporte de pago con cada trabajo que no cumple lo
-- acordado: va en el correo que pide la revisión. Tabla nueva, no cambia nada
-- de lo guardado.
CREATE TABLE IF NOT EXISTS "ReportPhoto" (
    "id" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "data" BYTEA NOT NULL,
    "size" INTEGER NOT NULL,
    "hash" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "entryId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,

    CONSTRAINT "ReportPhoto_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "ReportPhoto_entryId_hash_key" ON "ReportPhoto"("entryId", "hash");
CREATE INDEX IF NOT EXISTS "ReportPhoto_userId_idx" ON "ReportPhoto"("userId");

ALTER TABLE "ReportPhoto" ADD CONSTRAINT "ReportPhoto_entryId_fkey" FOREIGN KEY ("entryId") REFERENCES "TimeEntry"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ReportPhoto" ADD CONSTRAINT "ReportPhoto_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
