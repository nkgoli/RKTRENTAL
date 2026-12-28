-- When somebody corrected a note about a tenant that was there already.
ALTER TABLE "TenantNote" ADD COLUMN "editedAt" TIMESTAMP(3);
