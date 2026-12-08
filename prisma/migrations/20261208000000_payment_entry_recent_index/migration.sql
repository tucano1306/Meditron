-- Listas de trabajos por páginas: lo más reciente primero
CREATE INDEX "PaymentEntry_userId_startTime_idx" ON "PaymentEntry"("userId", "startTime");
