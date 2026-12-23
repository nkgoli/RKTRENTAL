-- A month that a lease doesn't run through to its end is charged by the day. The charge then says through
-- which day, so that the rest can follow when the lease goes on after all. Rent that was charged before
-- this is for whole months, and stays as it is.
ALTER TABLE "Charge" ADD COLUMN "coversThrough" DATE;

-- A setting of its own for the last month. Where the first days are free, it is still due in full.
ALTER TABLE "Lease" ADD COLUMN "prorateLastMonth" BOOLEAN NOT NULL DEFAULT true;
UPDATE "Lease" SET "prorateLastMonth" = false WHERE NOT "prorateFirstMonth";

-- One more of the terms that nobody can change once they are signed.
CREATE OR REPLACE FUNCTION invalidate_lease_terms() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF ROW(NEW."unitId", NEW."startDate", NEW."endDate", NEW."monthlyRent", NEW."deposit", NEW."lateFee",
    NEW."graceDays", NEW."rentDueDay", NEW."prorateFirstMonth", NEW."prorateLastMonth", NEW."moveInFee",
    NEW."petDeposit", NEW."occupants", NEW."templateId", NEW."templateVersion", NEW."termsSnapshot")
    IS DISTINCT FROM ROW(OLD."unitId", OLD."startDate", OLD."endDate", OLD."monthlyRent", OLD."deposit", OLD."lateFee",
    OLD."graceDays", OLD."rentDueDay", OLD."prorateFirstMonth", OLD."prorateLastMonth", OLD."moveInFee",
    OLD."petDeposit", OLD."occupants", OLD."templateId", OLD."templateVersion", OLD."termsSnapshot") THEN
    IF OLD."eSignStatus" = 'SIGNED' AND NOT EXISTS (SELECT 1 FROM "LeaseAgreement" WHERE "leaseId" = OLD."id") THEN
      RAISE EXCEPTION 'Historical signed terms are immutable; create a renewal';
    END IF;
    UPDATE "LeaseAgreement" SET "supersededAt" = CURRENT_TIMESTAMP
      WHERE "leaseId" = OLD."id" AND "supersededAt" IS NULL;
    IF FOUND THEN NEW."eSignStatus" = 'NOT_SENT'; NEW."signedAt" = NULL; END IF;
  END IF;
  RETURN NEW;
END $$;
