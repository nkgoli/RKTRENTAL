-- Since when a login has an email that its owner chose, and which one it had before. The old one can
-- take it back for a week.
ALTER TABLE "User" ADD COLUMN "emailChange" JSONB;
