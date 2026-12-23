-- Applicants who became tenants started with payment reminders by email turned off. Nobody had asked
-- them. Whoever has a login could turn them on or off since then, and keeps what they chose.
UPDATE "Tenant" AS t
SET "emailRemindersEnabled" = true
FROM "Application" AS a
WHERE a."promotedTenantId" = t."id"
  AND a."organizationId" = t."organizationId"
  AND NOT t."emailRemindersEnabled"
  AND NOT EXISTS (
    SELECT 1 FROM "User" AS u WHERE u."id" = t."userId" AND u."passwordHash" IS NOT NULL
  );
