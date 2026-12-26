-- What tenants chose while autopay was only a switch. It never took a payment, and none of them agreed
-- to an amount or a day, so nothing of it can be taken over: they set it up anew.
DROP TABLE "AutopaySetting";

CREATE TABLE "Autopay" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "unitId" TEXT NOT NULL,
  "paymentMethodId" TEXT NOT NULL,
  "daysBefore" INTEGER NOT NULL DEFAULT 0,
  "share" DECIMAL(12,2),
  "upTo" DECIMAL(12,2) NOT NULL,
  "since" TIMESTAMP(3) NOT NULL,
  "agreedAt" TIMESTAMP(3) NOT NULL,
  "stoppedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "Autopay_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "Autopay_daysBefore_check" CHECK ("daysBefore" BETWEEN 0 AND 10),
  CONSTRAINT "Autopay_amounts_check" CHECK ("upTo" > 0 AND ("share" IS NULL OR "share" BETWEEN 0.01 AND "upTo"))
);
CREATE UNIQUE INDEX "Autopay_id_organizationId_key" ON "Autopay"("id", "organizationId");
CREATE UNIQUE INDEX "Autopay_tenantId_unitId_key" ON "Autopay"("tenantId", "unitId");
CREATE INDEX "Autopay_organizationId_stoppedAt_idx" ON "Autopay"("organizationId", "stoppedAt");
ALTER TABLE "Autopay" ADD CONSTRAINT "Autopay_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Autopay" ADD CONSTRAINT "Autopay_tenantId_organizationId_fkey"
  FOREIGN KEY ("tenantId", "organizationId") REFERENCES "Tenant"("id", "organizationId") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Autopay" ADD CONSTRAINT "Autopay_unitId_organizationId_fkey"
  FOREIGN KEY ("unitId", "organizationId") REFERENCES "Unit"("id", "organizationId") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Autopay" ADD CONSTRAINT "Autopay_paymentMethodId_organizationId_fkey"
  FOREIGN KEY ("paymentMethodId", "organizationId") REFERENCES "PaymentMethod"("id", "organizationId") ON DELETE NO ACTION ON UPDATE CASCADE;

-- One try for the rent of each due day.
CREATE TABLE "AutopayRun" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "autopayId" TEXT NOT NULL,
  "leaseId" TEXT NOT NULL,
  "dueDate" DATE NOT NULL,
  "paymentMethodId" TEXT NOT NULL,
  "amount" DECIMAL(12,2) NOT NULL,
  "cardFee" DECIMAL(12,2) NOT NULL DEFAULT 0,
  "status" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "AutopayRun_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "AutopayRun_status_check" CHECK ("status" IN ('STARTED', 'DONE', 'NOTHING', 'MISSED'))
);
CREATE UNIQUE INDEX "AutopayRun_id_organizationId_key" ON "AutopayRun"("id", "organizationId");
CREATE UNIQUE INDEX "AutopayRun_autopayId_leaseId_dueDate_key" ON "AutopayRun"("autopayId", "leaseId", "dueDate");
CREATE INDEX "AutopayRun_organizationId_leaseId_dueDate_idx" ON "AutopayRun"("organizationId", "leaseId", "dueDate");
ALTER TABLE "AutopayRun" ADD CONSTRAINT "AutopayRun_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AutopayRun" ADD CONSTRAINT "AutopayRun_autopayId_organizationId_fkey"
  FOREIGN KEY ("autopayId", "organizationId") REFERENCES "Autopay"("id", "organizationId") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AutopayRun" ADD CONSTRAINT "AutopayRun_leaseId_organizationId_fkey"
  FOREIGN KEY ("leaseId", "organizationId") REFERENCES "Lease"("id", "organizationId") ON DELETE NO ACTION ON UPDATE CASCADE;
ALTER TABLE "AutopayRun" ADD CONSTRAINT "AutopayRun_paymentMethodId_organizationId_fkey"
  FOREIGN KEY ("paymentMethodId", "organizationId") REFERENCES "PaymentMethod"("id", "organizationId") ON DELETE NO ACTION ON UPDATE CASCADE;

-- The payments it made.
ALTER TABLE "Payment" ADD COLUMN "autopayRunId" TEXT;
CREATE UNIQUE INDEX "Payment_autopayRunId_organizationId_key" ON "Payment"("autopayRunId", "organizationId");
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_autopayRunId_organizationId_fkey"
  FOREIGN KEY ("autopayRunId", "organizationId") REFERENCES "AutopayRun"("id", "organizationId") ON DELETE NO ACTION ON UPDATE CASCADE;
