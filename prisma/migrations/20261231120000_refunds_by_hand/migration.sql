-- How a manager gave a payment back outside the app, when the bank took one back that they had written
-- down, and whether it was them who said how an online payment ended.
ALTER TABLE "Payment" ADD COLUMN "refundedWith" "PaidWith",
ADD COLUMN "refundNumber" TEXT,
ADD COLUMN "refundNote" TEXT,
ADD COLUMN "returnedOn" DATE,
ADD COLUMN "answeredByHand" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "Payment"
ADD CONSTRAINT "Payment_refund_by_hand" CHECK (
  "refundedWith" IS NOT NULL AND "status" = 'REFUNDED'
  OR "refundedWith" IS NULL AND "refundNumber" IS NULL AND "refundNote" IS NULL
),
ADD CONSTRAINT "Payment_returned" CHECK ("returnedOn" IS NULL OR "status" = 'FAILED');

-- The fee for a payment that the bank took back. There is one at most.
ALTER TABLE "Charge" ADD COLUMN "returnedPaymentId" TEXT;
CREATE UNIQUE INDEX "Charge_returnedPaymentId_organizationId_key" ON "Charge"("returnedPaymentId", "organizationId");
CREATE UNIQUE INDEX "Payment_id_organizationId_key" ON "Payment"("id", "organizationId");
ALTER TABLE "Charge" ADD CONSTRAINT "Charge_returnedPaymentId_organizationId_fkey" FOREIGN KEY ("returnedPaymentId", "organizationId") REFERENCES "Payment"("id", "organizationId") ON DELETE NO ACTION ON UPDATE CASCADE;
