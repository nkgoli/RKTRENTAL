-- Additive only: everything recorded so far was recorded and never sent, which is what RECORDED says.
ALTER TABLE "EmailDelivery"
  ADD COLUMN "html" TEXT,
  ADD COLUMN "status" TEXT NOT NULL DEFAULT 'RECORDED',
  ADD COLUMN "errorCode" TEXT,
  ADD COLUMN "providerId" TEXT,
  ADD COLUMN "finishedAt" TIMESTAMP(3);
ALTER TABLE "EmailDelivery" ADD CONSTRAINT "EmailDelivery_status_check"
  CHECK ("status" IN ('RECORDED', 'SENDING', 'ACCEPTED', 'FAILED', 'UNCERTAIN'));
CREATE INDEX "EmailDelivery_organizationId_recipient_sentAt_idx" ON "EmailDelivery"("organizationId", "recipient", "sentAt");

ALTER TABLE "LeaseAgreement" ADD COLUMN "sentById" TEXT;
