-- What a home looked like when its tenants moved in and when they left, room by room.
CREATE TYPE "ConditionAt" AS ENUM ('MOVE_IN', 'MOVE_OUT');
CREATE TYPE "ConditionSide" AS ENUM ('LANDLORD', 'TENANT');

CREATE TABLE "ConditionReport" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "leaseId" TEXT NOT NULL,
  "at" "ConditionAt" NOT NULL,
  "landlordOn" TIMESTAMP(3),
  "landlordBy" TEXT,
  "tenantOn" TIMESTAMP(3),
  "tenantBy" TEXT,
  "version" INTEGER NOT NULL DEFAULT 1,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ConditionReport_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ConditionReport_id_organizationId_key" ON "ConditionReport"("id", "organizationId");
CREATE UNIQUE INDEX "ConditionReport_leaseId_at_key" ON "ConditionReport"("leaseId", "at");
ALTER TABLE "ConditionReport"
  ADD CONSTRAINT "ConditionReport_organizationId_fkey"
    FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "ConditionReport_leaseId_organizationId_fkey"
    FOREIGN KEY ("leaseId", "organizationId") REFERENCES "Lease"("id", "organizationId") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "ConditionRoom" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "reportId" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "position" INTEGER NOT NULL,
  "beforeId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ConditionRoom_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ConditionRoom_id_organizationId_key" ON "ConditionRoom"("id", "organizationId");
CREATE INDEX "ConditionRoom_reportId_position_idx" ON "ConditionRoom"("reportId", "position");
CREATE INDEX "ConditionRoom_beforeId_idx" ON "ConditionRoom"("beforeId");
ALTER TABLE "ConditionRoom"
  ADD CONSTRAINT "ConditionRoom_reportId_organizationId_fkey"
    FOREIGN KEY ("reportId", "organizationId") REFERENCES "ConditionReport"("id", "organizationId") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "ConditionRoom_beforeId_organizationId_fkey"
    FOREIGN KEY ("beforeId", "organizationId") REFERENCES "ConditionRoom"("id", "organizationId") ON DELETE NO ACTION ON UPDATE CASCADE;

CREATE TABLE "ConditionEntry" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "roomId" TEXT NOT NULL,
  "side" "ConditionSide" NOT NULL,
  "by" TEXT NOT NULL,
  "byId" TEXT NOT NULL,
  "text" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ConditionEntry_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ConditionEntry_id_organizationId_key" ON "ConditionEntry"("id", "organizationId");
CREATE INDEX "ConditionEntry_roomId_createdAt_idx" ON "ConditionEntry"("roomId", "createdAt");
ALTER TABLE "ConditionEntry" ADD CONSTRAINT "ConditionEntry_roomId_organizationId_fkey"
  FOREIGN KEY ("roomId", "organizationId") REFERENCES "ConditionRoom"("id", "organizationId") ON DELETE CASCADE ON UPDATE CASCADE;

-- What becomes of a deposit after its tenants have left: a draft until it is sent to them.
CREATE TABLE "DepositReturn" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "leaseId" TEXT NOT NULL,
  "within" TEXT,
  "held" DECIMAL(12,2),
  "interest" DECIMAL(12,2),
  "sendTo" TEXT,
  "sendToBy" TEXT,
  "sendToOn" TIMESTAMP(3),
  "replyTo" TEXT,
  "paidWith" "PaidWith",
  "checkNumber" TEXT,
  "settledOn" DATE,
  "sentAt" TIMESTAMP(3),
  "sentBy" TEXT,
  "statement" JSONB,
  "letterId" TEXT,
  "remindedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "DepositReturn_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "DepositReturn_amounts_check" CHECK ("held" >= 0 AND "interest" >= 0),
  CONSTRAINT "DepositReturn_sent_check" CHECK (
    num_nonnulls("sentAt", "sentBy", "statement", "settledOn") IN (0, 4)
  )
);
CREATE UNIQUE INDEX "DepositReturn_id_organizationId_key" ON "DepositReturn"("id", "organizationId");
CREATE UNIQUE INDEX "DepositReturn_leaseId_organizationId_key" ON "DepositReturn"("leaseId", "organizationId");
CREATE UNIQUE INDEX "DepositReturn_letterId_organizationId_key" ON "DepositReturn"("letterId", "organizationId");
CREATE INDEX "DepositReturn_organizationId_sentAt_idx" ON "DepositReturn"("organizationId", "sentAt");
ALTER TABLE "DepositReturn"
  ADD CONSTRAINT "DepositReturn_organizationId_fkey"
    FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "DepositReturn_leaseId_organizationId_fkey"
    FOREIGN KEY ("leaseId", "organizationId") REFERENCES "Lease"("id", "organizationId") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "DepositReturn_letterId_organizationId_fkey"
    FOREIGN KEY ("letterId", "organizationId") REFERENCES "Document"("id", "organizationId") ON DELETE NO ACTION ON UPDATE CASCADE;

CREATE TABLE "DepositDeduction" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "returnId" TEXT NOT NULL,
  "what" TEXT NOT NULL,
  "amount" DECIMAL(12,2) NOT NULL,
  "roomId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "DepositDeduction_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "DepositDeduction_amount_check" CHECK ("amount" > 0)
);
CREATE UNIQUE INDEX "DepositDeduction_id_organizationId_key" ON "DepositDeduction"("id", "organizationId");
CREATE INDEX "DepositDeduction_returnId_createdAt_idx" ON "DepositDeduction"("returnId", "createdAt");
CREATE INDEX "DepositDeduction_roomId_idx" ON "DepositDeduction"("roomId");
ALTER TABLE "DepositDeduction"
  ADD CONSTRAINT "DepositDeduction_returnId_organizationId_fkey"
    FOREIGN KEY ("returnId", "organizationId") REFERENCES "DepositReturn"("id", "organizationId") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "DepositDeduction_roomId_organizationId_fkey"
    FOREIGN KEY ("roomId", "organizationId") REFERENCES "ConditionRoom"("id", "organizationId") ON DELETE NO ACTION ON UPDATE CASCADE;

-- Photos of a room, and what shows the cost of a deduction.
ALTER TABLE "Document"
  ADD COLUMN "conditionEntryId" TEXT,
  ADD COLUMN "depositDeductionId" TEXT;
CREATE UNIQUE INDEX "Document_conditionEntryId_organizationId_key" ON "Document"("conditionEntryId", "organizationId");
CREATE INDEX "Document_depositDeductionId_idx" ON "Document"("depositDeductionId");
ALTER TABLE "Document"
  ADD CONSTRAINT "Document_conditionEntryId_organizationId_fkey"
    FOREIGN KEY ("conditionEntryId", "organizationId") REFERENCES "ConditionEntry"("id", "organizationId") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "Document_depositDeductionId_organizationId_fkey"
    FOREIGN KEY ("depositDeductionId", "organizationId") REFERENCES "DepositDeduction"("id", "organizationId") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Document" DROP CONSTRAINT "Document_exactly_one_parent";
ALTER TABLE "Document" ADD CONSTRAINT "Document_exactly_one_parent" CHECK (
  num_nonnulls("leaseId", "propertyId", "unitId", "expenseId", "conditionEntryId", "depositDeductionId") = 1
);

-- What a settled deposit has left on the ledger, so that it can be taken back in one go.
ALTER TABLE "Charge" ADD COLUMN "depositReturnId" TEXT;
ALTER TABLE "Payment" ADD COLUMN "depositReturnId" TEXT;
CREATE INDEX "Charge_depositReturnId_idx" ON "Charge"("depositReturnId");
CREATE INDEX "Payment_depositReturnId_idx" ON "Payment"("depositReturnId");
ALTER TABLE "Charge" ADD CONSTRAINT "Charge_depositReturnId_organizationId_fkey"
  FOREIGN KEY ("depositReturnId", "organizationId") REFERENCES "DepositReturn"("id", "organizationId") ON DELETE NO ACTION ON UPDATE CASCADE;
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_depositReturnId_organizationId_fkey"
  FOREIGN KEY ("depositReturnId", "organizationId") REFERENCES "DepositReturn"("id", "organizationId") ON DELETE NO ACTION ON UPDATE CASCADE;
