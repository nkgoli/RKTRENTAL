-- A lease that was signed on paper or in another app. Nobody signs it here.
ALTER TYPE "ESignStatus" ADD VALUE 'SIGNED_ELSEWHERE';

-- The first rent the app charges, where the lease ran before that without it.
ALTER TABLE "Lease" ADD COLUMN "chargedFrom" DATE;
