-- Each landlord's own account at the provider that takes their tenants' payments. The money goes there.
CREATE TABLE "PaymentAccount" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "provider" TEXT NOT NULL,
  "accountId" TEXT NOT NULL,
  "live" BOOLEAN NOT NULL,
  "cards" TEXT NOT NULL DEFAULT 'pending',
  "bank" TEXT NOT NULL DEFAULT 'pending',
  "needsDetails" BOOLEAN NOT NULL DEFAULT true,
  "detailsDue" TIMESTAMP(3),
  "readyAt" TIMESTAMP(3),
  "checkedAt" TIMESTAMP(3),
  "stoppedAt" TIMESTAMP(3),
  "goneAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PaymentAccount_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "PaymentAccount_accountId_key" ON "PaymentAccount"("accountId");
CREATE INDEX "PaymentAccount_organizationId_idx" ON "PaymentAccount"("organizationId");
-- One at a time takes new payments. Test accounts and real ones never mix.
CREATE UNIQUE INDEX "PaymentAccount_one_in_use" ON "PaymentAccount"("organizationId", "provider", "live")
  WHERE "stoppedAt" IS NULL;
ALTER TABLE "PaymentAccount" ADD CONSTRAINT "PaymentAccount_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Some banks can't confirm an account at once: two small deposits do it, a day or two later.
ALTER TABLE "PaymentMethod"
  ADD COLUMN "setupId" TEXT,
  ADD COLUMN "confirmUrl" TEXT;
CREATE UNIQUE INDEX "PaymentMethod_setupId_key" ON "PaymentMethod"("setupId");
