-- A tenant may only be asked for a fee on top of the rent when they pay with a credit card.
ALTER TABLE "PaymentMethod" ADD COLUMN "funding" TEXT;
-- Until now there were only the test provider's cards, and those are credit cards.
UPDATE "PaymentMethod" SET "funding" = 'credit' WHERE "type" = 'card' AND "provider" = 'mock';
