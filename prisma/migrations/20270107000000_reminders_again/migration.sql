-- A lease got at most one reminder a day about the same balance. Now whoever sends another one is
-- asked first when somebody got theirs lately. The attempts themselves tell that.
DROP INDEX "PaymentReminderPreview_dedupeKey_key";
ALTER TABLE "PaymentReminderPreview" DROP COLUMN "dedupeKey";
