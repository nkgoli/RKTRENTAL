-- What comes in for a property besides the rent: from its laundry, or for a parking space that is let to
-- somebody who doesn't live there.
CREATE TYPE "IncomeCategory" AS ENUM ('FEES', 'LAUNDRY', 'PARKING', 'STORAGE', 'VENDING', 'OTHER');

-- Income that comes back. Every time it is due it is entered for itself.
CREATE TABLE "RepeatingIncome" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "propertyId" TEXT NOT NULL,
  "unitId" TEXT,
  "category" "IncomeCategory" NOT NULL,
  "amount" DECIMAL(12,2) NOT NULL,
  "payer" TEXT,
  "description" TEXT,
  "everyMonths" INTEGER NOT NULL,
  "startsOn" DATE NOT NULL,
  "endsOn" DATE,
  "nextOn" DATE,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "RepeatingIncome_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "RepeatingIncome_everyMonths_check" CHECK ("everyMonths" BETWEEN 1 AND 12)
);
CREATE UNIQUE INDEX "RepeatingIncome_id_organizationId_key" ON "RepeatingIncome"("id", "organizationId");
CREATE INDEX "RepeatingIncome_organizationId_propertyId_idx" ON "RepeatingIncome"("organizationId", "propertyId");
CREATE INDEX "RepeatingIncome_nextOn_idx" ON "RepeatingIncome"("nextOn");
CREATE INDEX "RepeatingIncome_unitId_idx" ON "RepeatingIncome"("unitId");
ALTER TABLE "RepeatingIncome"
  ADD CONSTRAINT "RepeatingIncome_organizationId_fkey"
    FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "RepeatingIncome_propertyId_organizationId_fkey"
    FOREIGN KEY ("propertyId", "organizationId") REFERENCES "Property"("id", "organizationId") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "RepeatingIncome_unitId_propertyId_organizationId_fkey"
    FOREIGN KEY ("unitId", "propertyId", "organizationId") REFERENCES "Unit"("id", "propertyId", "organizationId") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "OtherIncome" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "propertyId" TEXT NOT NULL,
  "unitId" TEXT,
  "category" "IncomeCategory" NOT NULL,
  "amount" DECIMAL(12,2) NOT NULL,
  "receivedOn" DATE NOT NULL,
  "description" TEXT,
  "payer" TEXT,
  "repeatingIncomeId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "OtherIncome_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "OtherIncome_organizationId_propertyId_receivedOn_idx" ON "OtherIncome"("organizationId", "propertyId", "receivedOn");
CREATE INDEX "OtherIncome_repeatingIncomeId_idx" ON "OtherIncome"("repeatingIncomeId");
CREATE INDEX "OtherIncome_unitId_receivedOn_idx" ON "OtherIncome"("unitId", "receivedOn");
ALTER TABLE "OtherIncome"
  ADD CONSTRAINT "OtherIncome_organizationId_fkey"
    FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "OtherIncome_propertyId_organizationId_fkey"
    FOREIGN KEY ("propertyId", "organizationId") REFERENCES "Property"("id", "organizationId") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "OtherIncome_unitId_propertyId_organizationId_fkey"
    FOREIGN KEY ("unitId", "propertyId", "organizationId") REFERENCES "Unit"("id", "propertyId", "organizationId") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "OtherIncome_repeatingIncomeId_organizationId_fkey"
    FOREIGN KEY ("repeatingIncomeId", "organizationId") REFERENCES "RepeatingIncome"("id", "organizationId") ON DELETE NO ACTION ON UPDATE CASCADE;
