-- Another rent, or another due day, can begin with a month that the manager picks. What a lease asks for
-- then is kept here, step by step; the columns beside it say what counts today. Empty: the same all along.
ALTER TABLE "Lease" ADD COLUMN "rentSteps" JSONB;

-- Terms can change without new signatures: by notice, or because both sides agreed in writing. The app
-- says so for the one change it is about, and nothing that was signed is touched then. Every other change
-- to what a signed lease says still asks for new signatures.
CREATE FUNCTION keeps_lease_signatures() RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT COALESCE(current_setting('rocketrental.keep_signatures', true), '') = 'on'
$$;

CREATE OR REPLACE FUNCTION invalidate_lease_terms() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF keeps_lease_signatures() THEN RETURN NEW; END IF;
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
