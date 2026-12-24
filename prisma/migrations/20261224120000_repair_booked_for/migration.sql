-- The day somebody comes to do a repair, once that is agreed.
ALTER TABLE "MaintenanceRequest" ADD COLUMN "bookedFor" DATE;
