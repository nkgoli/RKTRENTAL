-- A note can be about a lease, a home or a building as well. Those about tenants stay as they are.
ALTER TABLE "TenantNote" RENAME TO "Note";
ALTER TABLE "Note" RENAME CONSTRAINT "TenantNote_pkey" TO "Note_pkey";
ALTER TABLE "Note" RENAME CONSTRAINT "TenantNote_organizationId_fkey" TO "Note_organizationId_fkey";
ALTER TABLE "Note" RENAME CONSTRAINT "TenantNote_tenantId_organizationId_fkey" TO "Note_tenantId_organizationId_fkey";
ALTER INDEX "TenantNote_organizationId_tenantId_createdAt_idx" RENAME TO "Note_organizationId_tenantId_createdAt_idx";

ALTER TABLE "Note" ALTER COLUMN "tenantId" DROP NOT NULL,
ADD COLUMN "leaseId" TEXT,
ADD COLUMN "propertyId" TEXT,
ADD COLUMN "unitId" TEXT,
ADD CONSTRAINT "Note_exactly_one_subject" CHECK (
  num_nonnulls("tenantId", "leaseId", "propertyId") = 1
  AND ("unitId" IS NULL OR "propertyId" IS NOT NULL)
);

CREATE INDEX "Note_organizationId_leaseId_createdAt_idx" ON "Note"("organizationId", "leaseId", "createdAt");
CREATE INDEX "Note_organizationId_propertyId_unitId_createdAt_idx" ON "Note"("organizationId", "propertyId", "unitId", "createdAt");

ALTER TABLE "Note" ADD CONSTRAINT "Note_leaseId_organizationId_fkey" FOREIGN KEY ("leaseId", "organizationId") REFERENCES "Lease"("id", "organizationId") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Note" ADD CONSTRAINT "Note_propertyId_organizationId_fkey" FOREIGN KEY ("propertyId", "organizationId") REFERENCES "Property"("id", "organizationId") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Note" ADD CONSTRAINT "Note_unitId_propertyId_organizationId_fkey" FOREIGN KEY ("unitId", "propertyId", "organizationId") REFERENCES "Unit"("id", "propertyId", "organizationId") ON DELETE CASCADE ON UPDATE CASCADE;
