-- What can be put right in a condition report: the day somebody really moved, the words of a note, and
-- a signature that the tenants gave on paper, with whoever wrote it down.
ALTER TABLE "ConditionReport" ADD COLUMN "day" DATE,
ADD COLUMN "paperBy" TEXT,
ADD COLUMN "paperOn" TIMESTAMP(3);

ALTER TABLE "ConditionEntry" ADD COLUMN "editedAt" TIMESTAMP(3);
