import { Prisma } from '@prisma/client';
import { DEPOSIT_BACK_DAYS } from './core';

/**
 * How much of each settled payment went to a deposit, which is held and not earned. By the ledger's own
 * rules: payments, in the order they came in, settle charges in the order they were due
 * (`computeBalance`), and what somebody got back when they left is off their deposit first
 * (`owedCharges`). For sums of what was earned:
 * `LEFT JOIN (${depositsIn(id)}) held ON held."paymentId" = p.id`.
 */
export const depositsIn = (organizationId: string) => Prisma.sql`
  SELECT paid.id AS "paymentId",
         SUM(LEAST(paid.until, due.until) - GREATEST(paid.since, due.since)) AS amount
  FROM (
    SELECT c."leaseId", c.kind, SUM(c.kept) OVER w AS until, SUM(c.kept) OVER w - c.kept AS since
    FROM (
      SELECT c.*, CASE c.kind WHEN 'DEPOSIT' THEN c.amount - LEAST(c.amount, GREATEST(0,
          COALESCE(back.amount, 0) + c.amount - SUM(c.amount) OVER (
            PARTITION BY c."leaseId", c.kind ORDER BY c."dueDate", c.description, c.id)))
        ELSE c.amount END AS kept
      FROM "Charge" c
      LEFT JOIN (
        SELECT p."leaseId", SUM(p.amount) AS amount
        FROM "Payment" p
        JOIN "Lease" l ON l.id = p."leaseId" AND l."organizationId" = p."organizationId"
        WHERE p."organizationId" = ${organizationId}
          AND p.status = 'REFUNDED'
          AND l.status IN ('ENDED', 'TERMINATED')
          AND (p."refundedAt" IS NULL OR p."refundedAt" >= CASE
            WHEN l."moveOutDate" < l."endDate" OR l.term <> 'FIXED'
              THEN COALESCE(l."moveOutDate", l."endDate")
            ELSE l."endDate" END - make_interval(days => ${DEPOSIT_BACK_DAYS}::int))
        GROUP BY 1
      ) back ON back."leaseId" = c."leaseId"
      WHERE c."organizationId" = ${organizationId}
    ) c
    WINDOW w AS (PARTITION BY c."leaseId" ORDER BY c."dueDate", CASE c.kind
      WHEN 'RENT' THEN 0 WHEN 'DEPOSIT' THEN 1 WHEN 'LATE_FEE' THEN 2 ELSE 3 END, c.id)
  ) due
  JOIN (
    SELECT p.id, p."leaseId", SUM(p.amount) OVER w AS until, SUM(p.amount) OVER w - p.amount AS since
    FROM "Payment" p
    WHERE p."organizationId" = ${organizationId} AND p.status = 'SUCCEEDED'
    WINDOW w AS (PARTITION BY p."leaseId"
      ORDER BY COALESCE(p."paidAt", p."createdAt"), p."createdAt", p.id)
  ) paid ON paid."leaseId" = due."leaseId" AND paid.since < due.until AND paid.until > due.since
  WHERE due.kind = 'DEPOSIT'
  GROUP BY 1`;
