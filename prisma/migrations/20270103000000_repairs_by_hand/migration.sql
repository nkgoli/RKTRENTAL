-- A repair of the whole building: its hall, its roof, its boiler. It belongs to no home.
ALTER TABLE "MaintenanceRequest" ALTER COLUMN "unitId" DROP NOT NULL;

-- The key to the unit isn't looked at without one, so the property is all that says where it is.
CREATE INDEX "MaintenanceRequest_organizationId_propertyId_idx" ON "MaintenanceRequest"("organizationId", "propertyId");

-- When somebody corrected a comment that was there already.
ALTER TABLE "MaintenanceEvent" ADD COLUMN "editedAt" TIMESTAMP(3);
