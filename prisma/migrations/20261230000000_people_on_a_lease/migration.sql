-- Somebody can move in with a lease that runs already, and move out of one that goes on for the others.
-- A lease's tenants stay those who are on it now; whoever left has a row of their own.
ALTER TABLE "LeaseTenant" ADD COLUMN "joinedOn" DATE,
ADD COLUMN "addedAt" TIMESTAMP(3);

CREATE TABLE "FormerTenant" (
    "leaseId" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "isPrimary" BOOLEAN NOT NULL DEFAULT false,
    "joinedOn" DATE,
    "addedAt" TIMESTAMP(3),
    "leftOn" DATE NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FormerTenant_pkey" PRIMARY KEY ("leaseId","tenantId")
);

CREATE INDEX "FormerTenant_organizationId_tenantId_idx" ON "FormerTenant"("organizationId", "tenantId");

ALTER TABLE "FormerTenant" ADD CONSTRAINT "FormerTenant_leaseId_organizationId_fkey" FOREIGN KEY ("leaseId", "organizationId") REFERENCES "Lease"("id", "organizationId") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "FormerTenant" ADD CONSTRAINT "FormerTenant_tenantId_organizationId_fkey" FOREIGN KEY ("tenantId", "organizationId") REFERENCES "Tenant"("id", "organizationId") ON DELETE CASCADE ON UPDATE CASCADE;

-- Another tenant voids what is signed or out for signature, unless the app says that the signatures
-- stay: both sides agreed in writing, or somebody only moved out. Whom to call first, and since when
-- somebody lives there, is nothing that anybody signed.
CREATE OR REPLACE FUNCTION invalidate_lease_parties_or_draft() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE affected_id text;
BEGIN
  IF TG_OP = 'DELETE' THEN affected_id = OLD."leaseId"; ELSE affected_id = NEW."leaseId"; END IF;
  IF keeps_lease_signatures() THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
  END IF;
  IF TG_OP = 'UPDATE' AND NEW IS NOT DISTINCT FROM OLD THEN RETURN NEW; END IF;
  IF TG_TABLE_NAME = 'LeaseDraft' AND TG_OP = 'UPDATE' THEN
    IF NEW."data" IS NOT DISTINCT FROM OLD."data" THEN RETURN NEW; END IF;
  END IF;
  IF TG_TABLE_NAME = 'LeaseTenant' AND TG_OP = 'UPDATE' THEN
    IF NEW."leaseId" = OLD."leaseId" AND NEW."tenantId" = OLD."tenantId" THEN RETURN NEW; END IF;
  END IF;
  PERFORM "id" FROM "Lease" WHERE "id" = affected_id FOR UPDATE;
  UPDATE "LeaseAgreement" SET "supersededAt" = CURRENT_TIMESTAMP
    WHERE "leaseId" = affected_id AND "supersededAt" IS NULL;
  IF FOUND THEN UPDATE "Lease" SET "eSignStatus" = 'NOT_SENT', "signedAt" = NULL WHERE "id" = affected_id; END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
END $$;
