-- Rules that leases get after they were signed. Tenants are told of them and sign nothing.
CREATE TABLE "HouseRule" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "propertyId" TEXT,
  "leaseId" TEXT,
  "title" TEXT NOT NULL,
  "text" TEXT NOT NULL,
  "startsOn" DATE NOT NULL,
  "version" INTEGER NOT NULL DEFAULT 1,
  "changedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "told" INTEGER NOT NULL DEFAULT 0,
  "noticedAt" TIMESTAMP(3),
  "removedAt" TIMESTAMP(3),
  "sendKey" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "HouseRule_pkey" PRIMARY KEY ("id"),
  -- It holds in one building, for one lease, or everywhere.
  CONSTRAINT "HouseRule_place_check" CHECK ("propertyId" IS NULL OR "leaseId" IS NULL)
);
CREATE UNIQUE INDEX "HouseRule_id_organizationId_key" ON "HouseRule"("id", "organizationId");
CREATE UNIQUE INDEX "HouseRule_organizationId_sendKey_key" ON "HouseRule"("organizationId", "sendKey");
CREATE INDEX "HouseRule_propertyId_idx" ON "HouseRule"("propertyId");
CREATE INDEX "HouseRule_leaseId_idx" ON "HouseRule"("leaseId");
CREATE INDEX "HouseRule_noticedAt_idx" ON "HouseRule"("noticedAt");
ALTER TABLE "HouseRule"
  ADD CONSTRAINT "HouseRule_organizationId_fkey"
    FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "HouseRule_propertyId_organizationId_fkey"
    FOREIGN KEY ("propertyId", "organizationId") REFERENCES "Property"("id", "organizationId") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "HouseRule_leaseId_organizationId_fkey"
    FOREIGN KEY ("leaseId", "organizationId") REFERENCES "Lease"("id", "organizationId") ON DELETE CASCADE ON UPDATE CASCADE;

-- A file can be what a rule says, or say more about it.
ALTER TABLE "Document" ADD COLUMN "houseRuleId" TEXT;
CREATE INDEX "Document_houseRuleId_idx" ON "Document"("houseRuleId");
ALTER TABLE "Document" ADD CONSTRAINT "Document_houseRuleId_organizationId_fkey"
  FOREIGN KEY ("houseRuleId", "organizationId") REFERENCES "HouseRule"("id", "organizationId") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Document" DROP CONSTRAINT "Document_exactly_one_parent";
ALTER TABLE "Document" ADD CONSTRAINT "Document_exactly_one_parent" CHECK (
  num_nonnulls("leaseId", "propertyId", "unitId", "expenseId", "conditionEntryId", "depositDeductionId", "messageId", "houseRuleId") = 1
);
