-- Since when the app adds late fees by itself; empty while it doesn't.
ALTER TABLE "Organization" ADD COLUMN "lateFeesFrom" TIMESTAMP(3);

-- The late fees that it added.
ALTER TABLE "Charge" ADD COLUMN "automatic" BOOLEAN NOT NULL DEFAULT false;
