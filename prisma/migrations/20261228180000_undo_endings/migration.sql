-- A lease that was ended by mistake, or on the wrong day, can go back to what it was.
ALTER TABLE "Lease" ADD COLUMN "takenRent" JSONB, ADD COLUMN "beforeEnd" JSONB;
