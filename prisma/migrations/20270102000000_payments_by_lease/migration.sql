-- What a landlord has otherwise for one lease: no late fees added by the app, and since when it adds
-- them again; and no online payments.
ALTER TABLE "Lease" ADD COLUMN "lateFeesOff" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "lateFeesFrom" TIMESTAMP(3),
  ADD COLUMN "onlineOff" BOOLEAN NOT NULL DEFAULT false;

-- A tenant is told when it wasn't them who turned their autopay off.
ALTER TABLE "Autopay" ADD COLUMN "stoppedByOffice" BOOLEAN NOT NULL DEFAULT false;
