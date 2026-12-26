-- Somebody who helps a landlord, and what they may work on. Nobody else has areas: whoever runs the
-- company does everything, and tenants and owners have their own pages.
ALTER TYPE "UserRole" ADD VALUE 'HELPER';
CREATE TYPE "Area" AS ENUM ('REPAIRS', 'LEASING', 'MONEY');

ALTER TABLE "User"
  ADD COLUMN "areas" "Area"[] NOT NULL DEFAULT ARRAY[]::"Area"[],
  ADD CONSTRAINT "User_areas_of_helpers" CHECK (cardinality("areas") = 0 OR "role"::text = 'HELPER');

-- Whose news a note about a lease is, where it isn't for everybody who works with leases. Until now
-- the notes about payments, charges, autopay and deposits were told apart by nothing but their words.
ALTER TABLE "LeaseEvent" ADD COLUMN "area" "Area";
UPDATE "LeaseEvent" SET "area" = 'MONEY'
WHERE "kind" = 'NOTE'
  AND "message" ~ '^(Payment|Autopay|Deposit statement|Refund) | (changed|waived|removed|added automatically): ';
