-- Additive only. The refunded part of a payment got a row of its own on the day it went back, so its date
-- is known. A payment that was refunded in full kept only the day it was made: it stays without one.
ALTER TABLE "Payment" ADD COLUMN "refundedAt" TIMESTAMP(3);
UPDATE "Payment" SET "refundedAt" = "paidAt"
  WHERE "status" = 'REFUNDED' AND "providerReference" LIKE 'refund:%';
