-- Additive only. Whether a lease goes on from month to month was only in its wording, and its rent
-- stopped with its end date. Now the lease says so itself, and rent goes on for as long as it does.
CREATE TYPE "LeaseTerm" AS ENUM ('FIXED', 'FIXED_THEN_MONTHLY', 'MONTHLY');
ALTER TABLE "Lease"
  ADD COLUMN "term" "LeaseTerm" NOT NULL DEFAULT 'FIXED',
  ADD COLUMN "monthlyFrom" DATE;

-- What a lease was written with is in its draft, or in older ones beside its terms.
UPDATE "Lease" l
SET "term" = CASE
  WHEN 'month-to-month' IN (w."draft" ->> 'endOption', w."draft" ->> 'leaseType')
    THEN 'MONTHLY'::"LeaseTerm"
  ELSE 'FIXED_THEN_MONTHLY'::"LeaseTerm"
END
FROM (
  SELECT s."id", COALESCE(
    NULLIF(d."data" -> 'draft', 'null'::jsonb),
    NULLIF(s."termsSnapshot" -> 'wizard', 'null'::jsonb)
  ) AS "draft"
  FROM "Lease" s
  LEFT JOIN "LeaseDraft" d ON d."leaseId" = s."id"
) w
WHERE w."id" = l."id"
  AND (
    'month-to-month' IN (w."draft" ->> 'endOption', w."draft" ->> 'leaseType')
    OR w."draft" -> 'options' ? 'auto-renew'
  );

-- Nobody is billed for months that have gone by. Where a lease is past its end date already, rent
-- starts again with this month, or with the month in which money came in that no charge was there for.
WITH "past" AS (
  SELECT l."id", l."endDate" + 1 AS "after", COALESCE((
    SELECT SUM(c."amount") FROM "Charge" c WHERE c."leaseId" = l."id"
  ), 0) AS "charged"
  FROM "Lease" l
  WHERE l."status" = 'ACTIVE'
    AND l."term" <> 'FIXED'
    AND l."endDate" < (now() AT TIME ZONE 'UTC')::date
), "paid" AS (
  SELECT p."leaseId", COALESCE(p."paidAt", p."createdAt") AS "at", SUM(p."amount") OVER (
    PARTITION BY p."leaseId" ORDER BY COALESCE(p."paidAt", p."createdAt"), p."createdAt", p."id"
  ) AS "total"
  FROM "Payment" p
  JOIN "past" ON "past"."id" = p."leaseId"
  WHERE p."status" = 'SUCCEEDED'
), "resumes" AS (
  SELECT "past"."id", "past"."after", LEAST(
    date_trunc('month', now() AT TIME ZONE 'UTC')::date,
    (
      SELECT date_trunc('month', MIN("paid"."at"))::date
      FROM "paid"
      WHERE "paid"."leaseId" = "past"."id"
        AND "paid"."at" >= "past"."after"
        AND "paid"."total" > "past"."charged"
    )
  ) AS "from"
  FROM "past"
)
UPDATE "Lease" l
SET "monthlyFrom" = r."from"
FROM "resumes" r
WHERE r."id" = l."id" AND r."from" > r."after";

-- One that is over was never charged for the time after its end date either, up to the next lease
-- that wasn't called off before it began.
UPDATE "Lease" l
SET "monthlyFrom" = COALESCE(l."moveOutDate" + 1, (
  SELECT MIN(n."startDate")
  FROM "Lease" n
  WHERE n."unitId" = l."unitId" AND n."startDate" > l."endDate" AND n."status" <> 'DRAFT'
    AND (n."status" = 'ACTIVE' OR COALESCE(n."moveOutDate", n."endDate")
      >= n."startDate" + CASE WHEN n."status" = 'TERMINATED' THEN 1 ELSE 0 END)
))
WHERE l."status" IN ('ENDED', 'TERMINATED')
  AND l."term" <> 'FIXED'
  AND COALESCE(l."moveOutDate" > l."endDate", true);
