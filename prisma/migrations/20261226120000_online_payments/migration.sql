-- What tenants pay with: the landlord's account at the provider that it was saved in, and whether it can
-- still be used.
ALTER TABLE "PaymentMethod"
  ADD COLUMN "accountId" TEXT,
  ADD COLUMN "customer" TEXT,
  ADD COLUMN "problem" TEXT,
  ADD COLUMN "removedAt" TIMESTAMP(3);

-- A payment made in the app is on the ledger before the provider is asked for its money. This is what it
-- is asked with, so that it can be asked again when the answer got lost, and why no money came.
ALTER TABLE "Payment"
  ADD COLUMN "paymentMethodId" TEXT,
  ADD COLUMN "cardFee" DECIMAL(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN "requestKey" TEXT,
  ADD COLUMN "askedAt" TIMESTAMP(3),
  ADD COLUMN "failure" TEXT;
CREATE UNIQUE INDEX "Payment_requestKey_key" ON "Payment"("requestKey");
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_paymentMethodId_organizationId_fkey"
  FOREIGN KEY ("paymentMethodId", "organizationId") REFERENCES "PaymentMethod"("id", "organizationId") ON DELETE NO ACTION ON UPDATE CASCADE;

-- Autopay worked like this already, with its own record of it.
UPDATE "Payment" p
SET "paymentMethodId" = r."paymentMethodId",
    "cardFee" = r."cardFee",
    "requestKey" = 'autopay-' || r."id",
    "askedAt" = r."createdAt"
FROM "AutopayRun" r
WHERE r."id" = p."autopayRunId";
UPDATE "AutopayRun" SET "status" = 'DONE' WHERE "status" = 'STARTED';
ALTER TABLE "AutopayRun"
  DROP COLUMN "cardFee",
  DROP CONSTRAINT "AutopayRun_status_check",
  ADD CONSTRAINT "AutopayRun_status_check" CHECK ("status" IN ('DONE', 'NOTHING', 'MISSED'));

-- "Card" and "Bank" only repeated what kind of method it is.
UPDATE "PaymentMethod" SET "brand" = NULL WHERE "brand" IN ('Card', 'Bank');
