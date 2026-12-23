-- What is paid on a property's loans, once a month. A yearly sum was kept on the property before, but
-- there was nowhere to enter it. Where there is one it moves here. Nobody knows when it began, so it
-- goes on counting for every month.
CREATE TABLE "Mortgage" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "propertyId" TEXT NOT NULL,
  "lender" TEXT,
  "monthlyPayment" DECIMAL(12,2) NOT NULL,
  "firstPaymentOn" DATE,
  "lastPaymentOn" DATE,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "Mortgage_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "Mortgage_organizationId_propertyId_idx" ON "Mortgage"("organizationId", "propertyId");
ALTER TABLE "Mortgage" ADD CONSTRAINT "Mortgage_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Mortgage" ADD CONSTRAINT "Mortgage_propertyId_organizationId_fkey"
  FOREIGN KEY ("propertyId", "organizationId") REFERENCES "Property"("id", "organizationId") ON DELETE CASCADE ON UPDATE CASCADE;

INSERT INTO "Mortgage" ("id", "organizationId", "propertyId", "monthlyPayment", "updatedAt")
SELECT 'mortgage-' || "id", "organizationId", "id", ROUND("annualDebtService" / 12, 2), CURRENT_TIMESTAMP
FROM "Property" WHERE ROUND("annualDebtService" / 12, 2) > 0;
ALTER TABLE "Property" DROP COLUMN "annualDebtService";
