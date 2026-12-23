import { Prisma, type PrismaClient } from '@prisma/client';
import { db } from '@/lib/db/client';
import { centsToDecimal, startOfUtcDay, toCents } from '@/lib/ledger/core';
import { paymentsDue, type LoanTerms, type MortgageInput, type PaidLoans } from './core';

/** What a manager can do something about. */
export class MortgageError extends Error {}

export type MortgageRow = LoanTerms & {
  id: string;
  propertyId: string;
  lender: string | null;
};

/** The loans of every property, or of one: those that go on first, then the latest. */
export async function listMortgages(
  organizationId: string,
  propertyId?: string,
  client: PrismaClient = db,
): Promise<MortgageRow[]> {
  const rows = await client.mortgage.findMany({
    where: { organizationId, propertyId, property: { archivedAt: propertyId ? undefined : null } },
    orderBy: [
      { lastPaymentOn: { sort: 'desc', nulls: 'first' } },
      { firstPaymentOn: { sort: 'desc', nulls: 'last' } },
      { id: 'asc' },
    ],
  });
  return rows.map(({ id, propertyId, lender, monthlyPayment, firstPaymentOn, lastPaymentOn }) => ({
    id,
    propertyId,
    lender,
    monthlyCents: toCents(monthlyPayment),
    firstPaymentOn,
    lastPaymentOn,
  }));
}

/**
 * The month in which the records of each property begin: when it was added, or of the first rent or
 * expense entered for an earlier day.
 */
async function recordsBegin(
  organizationId: string,
  propertyIds: string[],
  client: PrismaClient,
): Promise<Map<string, Date>> {
  const ids = Prisma.join(propertyIds);
  const rows = await client.$queryRaw<{ id: string; month: Date }[]>`
    SELECT p.id, date_trunc('month', LEAST(p."createdAt", rent.first, cost.first)) AS month
    FROM "Property" p
    LEFT JOIN (
      SELECT u."propertyId", MIN(paid."paidAt") AS first
      FROM "Payment" paid
      JOIN "Lease" l ON l.id = paid."leaseId" AND l."organizationId" = paid."organizationId"
      JOIN "Unit" u ON u.id = l."unitId" AND u."organizationId" = l."organizationId"
      WHERE paid."organizationId" = ${organizationId} AND paid.status = 'SUCCEEDED'
        AND u."propertyId" IN (${ids})
      GROUP BY 1
    ) rent ON rent."propertyId" = p.id
    LEFT JOIN (
      SELECT "propertyId", MIN("occurredOn") AS first
      FROM "Expense"
      WHERE "organizationId" = ${organizationId} AND "propertyId" IN (${ids})
      GROUP BY 1
    ) cost ON cost."propertyId" = p.id
    WHERE p."organizationId" = ${organizationId} AND p.id IN (${ids})`;
  return new Map(rows.map(({ id, month }) => [id, month]));
}

/** What was paid on the loans of each property that has any, in a range and until today. */
export async function loanPayments(
  organizationId: string,
  range: { start: Date; end: Date },
  { propertyId, now, client = db }: { propertyId?: string; now: Date; client?: PrismaClient },
): Promise<Map<string, PaidLoans>> {
  const mortgages = Map.groupBy(
    await listMortgages(organizationId, propertyId, client),
    (mortgage) => mortgage.propertyId,
  );
  if (!mortgages.size) return new Map();
  const begin = await recordsBegin(organizationId, [...mortgages.keys()], client);
  const tomorrow = new Date(startOfUtcDay(now).getTime() + 86_400_000);
  const before = range.end < tomorrow ? range.end : tomorrow;
  return new Map(
    [...mortgages].map(([id, loans]) => {
      const since = begin.get(id)!;
      return [
        id,
        { since, payments: paymentsDue(loans, since > range.start ? since : range.start, before) },
      ];
    }),
  );
}

/** Adds a mortgage, or puts right what was entered about one. */
export async function saveMortgage(
  organizationId: string,
  mortgageId: string | null,
  propertyId: string,
  { monthlyCents, firstPaymentOn, lastPaymentOn, lender }: MortgageInput,
  client: PrismaClient = db,
): Promise<void> {
  const data = {
    lender,
    monthlyPayment: centsToDecimal(monthlyCents),
    firstPaymentOn,
    lastPaymentOn,
  };
  if (mortgageId) {
    const { count } = await client.mortgage.updateMany({
      where: { id: mortgageId, organizationId },
      data,
    });
    if (!count) throw new MortgageError('This mortgage was removed.');
    return;
  }
  const property = await client.property.findFirst({
    where: { id: propertyId, organizationId },
    select: { id: true },
  });
  if (!property) throw new MortgageError('This property was removed.');
  await client.mortgage.create({ data: { ...data, organizationId, propertyId } });
}

export async function removeMortgage(
  organizationId: string,
  mortgageId: string,
  client: PrismaClient = db,
): Promise<void> {
  await client.mortgage.deleteMany({ where: { id: mortgageId, organizationId } });
}
