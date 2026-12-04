-- Creador de la aplicación: el único que crea empresas y es administrador
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "isAppOwner" BOOLEAN NOT NULL DEFAULT false;

-- La primera cuenta de la aplicación es la del creador (si todavía no hay uno)
UPDATE "User" SET "isAppOwner" = true
WHERE "id" = (SELECT "id" FROM "User" ORDER BY "createdAt" ASC, "id" ASC LIMIT 1)
  AND NOT EXISTS (SELECT 1 FROM "User" WHERE "isAppOwner" = true);
