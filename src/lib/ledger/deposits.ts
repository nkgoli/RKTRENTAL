import { Prisma, type PrismaClient } from '@prisma/client';
import { centsToDecimal, EARLY_DAYS, owedCharges, readSteps, settle, type Cents } from './core';
import { toLedgerCharge, toLedgerPayment } from './store';

/** A charge or a payment of a lease that has a deposit. */
type Row = {
  leaseId: string;
  id: string;
  amount: Prisma.Decimal;
  description: string | null;
  depositReturnId: string | null;
} & (
  | { charge: Prisma.ChargeGetPayload<object>['kind']; dueDate: Date; coversThrough: Date | null }
  | {
      charge: null;
      status: 'SUCCEEDED' | 'REFUNDED';
      paidAt: Date | null;
      refundedAt: Date | null;
      createdAt: Date;
    }
);

/**
 * How much of each settled payment went to a deposit, which is held and not earned. It is what the
 * ledger settles with it (`settle`), where what somebody got back when they left is off their deposit
 * first (`owedCharges`). For sums of what was earned:
 * `LEFT JOIN (${await depositsIn(id, client, now)}) held ON held."paymentId" = p.id`.
 *
 * A lease's rows are read up to the payment that left nothing open once every deposit was due: no later
 * one can go to a deposit. Nothing is held on a lease whose deposit is settled.
 */
export async function depositsIn(
  organizationId: string,
  client: PrismaClient,
  now: Date,
): Promise<Prisma.Sql> {
  const [rows, over] = await Promise.all([
    client.$queryRaw<Row[]>`
      WITH mine AS (
        SELECT DISTINCT "leaseId" FROM "Charge"
        WHERE "organizationId" = ${organizationId} AND kind = 'DEPOSIT' AND amount > 0
          AND "depositReturnId" IS NULL
      ), entry AS (
        SELECT "leaseId", id, amount, description, "depositReturnId",
               kind::text AS charge, "dueDate", "coversThrough",
               NULL AS status, NULL::timestamp AS "paidAt", NULL::timestamp AS "refundedAt", "createdAt",
               "dueDate" - make_interval(days => ${EARLY_DAYS}::int) AS at,
               amount AS owed, (kind = 'DEPOSIT')::int AS deposit
        FROM "Charge" JOIN mine USING ("leaseId")
        WHERE "organizationId" = ${organizationId}
        UNION ALL
        SELECT "leaseId", id, amount, NULL, "depositReturnId", NULL, NULL, NULL,
               status::text, "paidAt", "refundedAt", "createdAt",
               COALESCE("paidAt", "createdAt"),
               CASE status WHEN 'SUCCEEDED' THEN -amount ELSE 0 END, 0
        FROM "Payment" JOIN mine USING ("leaseId")
        WHERE "organizationId" = ${organizationId} AND status IN ('SUCCEEDED', 'REFUNDED')
      ), clear AS (
        SELECT "leaseId", MIN(at) AS at
        FROM (
          SELECT "leaseId", at, charge, SUM(owed) OVER w AS open,
                 SUM(deposit) OVER (PARTITION BY "leaseId") - SUM(deposit) OVER w AS "toCome"
          FROM entry WINDOW w AS (PARTITION BY "leaseId" ORDER BY at, charge NULLS LAST, id)
        ) run
        WHERE charge IS NULL AND open <= 0 AND "toCome" = 0
        GROUP BY 1
      )
      SELECT entry.* FROM entry LEFT JOIN clear USING ("leaseId")
      WHERE clear.at IS NULL OR entry.at <= clear.at OR status = 'REFUNDED'`,
    client.lease.findMany({
      where: {
        organizationId,
        status: { in: ['ENDED', 'TERMINATED'] },
        charges: { some: { kind: 'DEPOSIT', amount: { gt: 0 }, depositReturnId: null } },
      },
      select: {
        id: true,
        status: true,
        startDate: true,
        endDate: true,
        moveOutDate: true,
        term: true,
        rentDueDay: true,
        rentSteps: true,
        prorateLastMonth: true,
      },
    }),
  ]);
  const ended = new Map(over.map((lease) => [lease.id, lease]));
  const held = new Map<string, Cents>();
  for (const [leaseId, own] of Map.groupBy(rows, (row) => row.leaseId)) {
    const charges = own.flatMap((row) =>
      row.charge ? toLedgerCharge({ ...row, kind: row.charge, payBy: null }) : [],
    );
    const payments = own.flatMap((row) =>
      row.charge ? [] : toLedgerPayment({ ...row, providerReference: null }),
    );
    const lease = ended.get(leaseId);
    const owed = lease
      ? owedCharges({ ...lease, steps: readSteps(lease.rentSteps) }, charges, payments)
      : charges;
    for (const [{ kind }, parts] of settle(owed, payments, now))
      if (kind === 'DEPOSIT')
        for (const { payment, cents } of parts)
          held.set(payment.id!, (held.get(payment.id!) ?? 0) + cents);
  }
  return Prisma.sql`
    SELECT * FROM unnest(${[...held.keys()]}::text[], ${[...held.values()].map(centsToDecimal)}::numeric[])
      AS held("paymentId", amount)`;
}
