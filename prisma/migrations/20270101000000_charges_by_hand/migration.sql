-- More time to pay a charge: the last day on which it isn't late. The day it is due stays, because it
-- says which rent it is.
ALTER TABLE "Charge" ADD COLUMN "payBy" DATE;

-- What a manager made of rent that a lease has still to charge.
ALTER TABLE "Lease" ADD COLUMN "comingRent" JSONB;
