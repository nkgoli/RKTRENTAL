-- A template that leases were written from can't be deleted, but it can be put away: no new lease
-- starts from it then.
ALTER TABLE "LeaseTemplate" ADD COLUMN "archivedAt" TIMESTAMP(3);
