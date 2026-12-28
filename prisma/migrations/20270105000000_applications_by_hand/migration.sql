-- Somebody who doesn't want the home any more.
ALTER TYPE "ApplicationStatus" ADD VALUE 'WITHDRAWN';

-- One on paper can come without an email address. What the office notes about it, nobody else sees.
ALTER TABLE "Application"
  ALTER COLUMN "applicantEmail" DROP NOT NULL,
  ADD COLUMN "note" TEXT;
