-- What applicants can fill in about themselves, and what a manager measures all of them by.
ALTER TABLE "Application"
  ADD COLUMN "phone" TEXT,
  ADD COLUMN "monthlyIncome" DECIMAL(12,2),
  ADD COLUMN "moveInDate" DATE;
ALTER TABLE "ApplicationInvitation" ADD COLUMN "draft" JSONB;
ALTER TABLE "Organization"
  ADD COLUMN "minIncomeTimes" DECIMAL(4,2),
  ADD COLUMN "minCreditScore" INTEGER;
-- A screening made outside the app is written down by hand, so it says by whom.
ALTER TABLE "ScreeningReport" ADD COLUMN "recordedById" TEXT;
