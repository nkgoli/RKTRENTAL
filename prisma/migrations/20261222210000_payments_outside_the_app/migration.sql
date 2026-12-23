-- Additive only. Money that a manager got outside the app says how it was paid. What was recorded
-- before this stays without: nobody was asked.
CREATE TYPE "PaidWith" AS ENUM ('CHECK', 'CASH', 'ZELLE', 'MONEY_ORDER', 'BANK_TRANSFER', 'OTHER');
ALTER TABLE "Payment"
  ADD COLUMN "paidWith" "PaidWith",
  ADD COLUMN "checkNumber" TEXT,
  ADD COLUMN "note" TEXT;
