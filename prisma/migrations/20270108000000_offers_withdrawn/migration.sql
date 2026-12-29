-- An offer of a new lease can be taken back. It stays on record, and no longer counts.
ALTER TABLE "RenewalOffer" ADD COLUMN "withdrawnAt" TIMESTAMP(3);
