-- The kinds of cost that a tax return asks for, and two more that landlords have.
ALTER TYPE "ExpenseCategory" ADD VALUE 'ADVERTISING';
ALTER TYPE "ExpenseCategory" ADD VALUE 'TRAVEL';
ALTER TYPE "ExpenseCategory" ADD VALUE 'CLEANING';
ALTER TYPE "ExpenseCategory" ADD VALUE 'COMMISSIONS';
ALTER TYPE "ExpenseCategory" ADD VALUE 'LEGAL';
ALTER TYPE "ExpenseCategory" ADD VALUE 'SUPPLIES';
ALTER TYPE "ExpenseCategory" ADD VALUE 'HOA';
ALTER TYPE "ExpenseCategory" ADD VALUE 'IMPROVEMENTS';
ALTER TYPE "DocumentKind" ADD VALUE 'RECEIPT';

-- A cost that comes back. Every time it is due it is entered as an expense of its own.
CREATE TABLE "RepeatingCost" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "propertyId" TEXT NOT NULL,
  "category" "ExpenseCategory" NOT NULL,
  "amount" DECIMAL(12,2) NOT NULL,
  "vendor" TEXT,
  "description" TEXT,
  "everyMonths" INTEGER NOT NULL,
  "startsOn" DATE NOT NULL,
  "endsOn" DATE,
  "nextOn" DATE,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "RepeatingCost_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "RepeatingCost_everyMonths_check" CHECK ("everyMonths" BETWEEN 1 AND 12)
);
CREATE UNIQUE INDEX "RepeatingCost_id_organizationId_key" ON "RepeatingCost"("id", "organizationId");
CREATE INDEX "RepeatingCost_organizationId_propertyId_idx" ON "RepeatingCost"("organizationId", "propertyId");
CREATE INDEX "RepeatingCost_nextOn_idx" ON "RepeatingCost"("nextOn");
ALTER TABLE "RepeatingCost"
  ADD CONSTRAINT "RepeatingCost_organizationId_fkey"
    FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "RepeatingCost_propertyId_organizationId_fkey"
    FOREIGN KEY ("propertyId", "organizationId") REFERENCES "Property"("id", "organizationId") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "Expense" ADD COLUMN "repeatingCostId" TEXT;
CREATE INDEX "Expense_repeatingCostId_idx" ON "Expense"("repeatingCostId");
ALTER TABLE "Expense" ADD CONSTRAINT "Expense_repeatingCostId_organizationId_fkey"
  FOREIGN KEY ("repeatingCostId", "organizationId") REFERENCES "RepeatingCost"("id", "organizationId") ON DELETE NO ACTION ON UPDATE CASCADE;

-- A receipt goes with its cost, and with nothing else.
ALTER TABLE "Document" ADD COLUMN "expenseId" TEXT;
CREATE INDEX "Document_organizationId_expenseId_idx" ON "Document"("organizationId", "expenseId");
ALTER TABLE "Document" ADD CONSTRAINT "Document_expenseId_organizationId_fkey"
  FOREIGN KEY ("expenseId", "organizationId") REFERENCES "Expense"("id", "organizationId") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Document" DROP CONSTRAINT "Document_exactly_one_parent";
ALTER TABLE "Document" ADD CONSTRAINT "Document_exactly_one_parent" CHECK (
  num_nonnulls("leaseId", "propertyId", "unitId", "expenseId") = 1
);

-- How much of a loan payment is interest: by the loan itself, or as the lender reported it.
ALTER TABLE "Mortgage"
  ADD COLUMN "loanAmount" DECIMAL(12,2),
  ADD COLUMN "interestRate" DECIMAL(6,3);
CREATE UNIQUE INDEX "Mortgage_id_organizationId_key" ON "Mortgage"("id", "organizationId");
CREATE TABLE "LoanInterest" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "mortgageId" TEXT NOT NULL,
  "year" INTEGER NOT NULL,
  "amount" DECIMAL(12,2) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "LoanInterest_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "LoanInterest_mortgageId_year_key" ON "LoanInterest"("mortgageId", "year");
ALTER TABLE "LoanInterest" ADD CONSTRAINT "LoanInterest_mortgageId_organizationId_fkey"
  FOREIGN KEY ("mortgageId", "organizationId") REFERENCES "Mortgage"("id", "organizationId") ON DELETE CASCADE ON UPDATE CASCADE;

-- What is written off for taxes, and since when.
ALTER TABLE "Property"
  ADD COLUMN "buildingValue" DECIMAL(12,2),
  ADD COLUMN "rentedSince" DATE;
