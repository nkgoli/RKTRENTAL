-- What a manager says about a payout they made themselves: when, how, and what they kept of the money.
ALTER TABLE "Payout" ADD COLUMN "sentOn" DATE,
ADD COLUMN "keptAmount" DECIMAL(12,2) NOT NULL DEFAULT 0,
ADD COLUMN "paidWith" "PaidWith",
ADD COLUMN "checkNumber" TEXT,
ADD COLUMN "note" TEXT;

-- All of it can be kept, for a repair that cost as much.
ALTER TABLE "Payout" DROP CONSTRAINT "Payout_positive_amount",
ADD CONSTRAINT "Payout_positive_amount" CHECK ("amount" >= 0 AND "keptAmount" >= 0 AND "amount" + "keptAmount" > 0);
