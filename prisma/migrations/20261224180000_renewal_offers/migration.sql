-- A new lease offered to the tenants of one that ends, and what they said to it.
CREATE TYPE "OfferAnswer" AS ENUM ('AGREED', 'DECLINED');
CREATE TABLE "RenewalOffer" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "leaseId" TEXT NOT NULL,
  "monthlyRent" DECIMAL(12,2) NOT NULL,
  "endDate" DATE NOT NULL,
  "sentAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "sentById" TEXT NOT NULL,
  "remindedAt" TIMESTAMP(3),
  "answer" "OfferAnswer",
  "answeredAt" TIMESTAMP(3),
  "answeredById" TEXT,
  CONSTRAINT "RenewalOffer_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "RenewalOffer_answer_check" CHECK (
    ("answer" IS NULL) = ("answeredAt" IS NULL) AND ("answer" IS NULL) = ("answeredById" IS NULL)
  )
);
CREATE INDEX "RenewalOffer_organizationId_leaseId_sentAt_idx" ON "RenewalOffer"("organizationId", "leaseId", "sentAt");
ALTER TABLE "RenewalOffer" ADD CONSTRAINT "RenewalOffer_leaseId_organizationId_fkey"
  FOREIGN KEY ("leaseId", "organizationId") REFERENCES "Lease"("id", "organizationId") ON DELETE CASCADE ON UPDATE CASCADE;
