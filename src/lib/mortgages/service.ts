import { Prisma, type Mortgage, type PrismaClient } from '@prisma/client';
import { db } from '@/lib/db/client';
import {
  addMonths,
  centsToDecimal,
  monthKey,
  monthStart,
  startOfUtcDay,
  toCents,
  type Cents,
} from '@/lib/ledger/core';
import {
  paymentsDue,
  type Borrowed,
  type LoanTerms,
  type MortgageInput,
  type PaidLoans,
} from './core';

/** What a manager can do something about. */
export class MortgageError extends Error {}

export type MortgageRow = LoanTerms &
  Borrowed & {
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
  return rows.map(mortgageRow);
}

export const mortgageRow = ({
  id,
  propertyId,
  lender,
  monthlyPayment,
  firstPaymentOn,
  lastPaymentOn,
  loanAmount,
  interestRate,
}: Mortgage): MortgageRow => ({
  id,
  propertyId,
  lender,
  monthlyCents: toCents(monthlyPayment),
  firstPaymentOn,
  lastPaymentOn,
  amountCents: loanAmount && toCents(loanAmount),
  rate: interestRate && Number(interestRate),
});

/**
 * The month in which the records of each property begin: when it was added, or of the first rent, other
 * income or expense entered for an earlier day. An old improvement is no sign that anything else is
 * known.
 */
async function recordsBegin(
  organizationId: string,
  propertyIds: string[],
  client: PrismaClient,
): Promise<Map<string, Date>> {
  const ids = Prisma.join(propertyIds);
  const rows = await client.$queryRaw<{ id: string; month: Date }[]>`
    SELECT p.id,
      date_trunc('month', LEAST(p."createdAt", rent.first, other.first, cost.first)) AS month
    FROM "Property" p
    LEFT JOIN (
      SELECT u."propertyId", MIN(paid."paidAt") AS first
      FROM "Payment" paid
      JOIN "Lease" l ON l.id = paid."leaseId" AND l."organizationId" = paid."organizationId"
      JOIN "Unit" u ON u.id = l."unitId" AND u."organizationId" = l."organizationId"
      WHERE paid."organizationId" = ${organizationId}
        -- A deposit was there as well, also once it went back.
        AND (paid.status = 'SUCCEEDED' OR paid."depositReturnId" IS NOT NULL)
        AND u."propertyId" IN (${ids})
      GROUP BY 1
    ) rent ON rent."propertyId" = p.id
    LEFT JOIN (
      SELECT "propertyId", MIN("receivedOn") AS first
      FROM "OtherIncome"
      WHERE "organizationId" = ${organizationId} AND "propertyId" IN (${ids})
      GROUP BY 1
    ) other ON other."propertyId" = p.id
    LEFT JOIN (
      SELECT "propertyId", MIN("occurredOn") AS first
      FROM "Expense"
      WHERE "organizationId" = ${organizationId} AND "propertyId" IN (${ids})
        AND category <> 'IMPROVEMENTS'
      GROUP BY 1
    ) cost ON cost."propertyId" = p.id
    WHERE p."organizationId" = ${organizationId} AND p.id IN (${ids})`;
  return new Map(rows.map(({ id, month }) => [id, month]));
}

const tomorrowOf = (now: Date) => new Date(startOfUtcDay(now).getTime() + 86_400_000);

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
  const tomorrow = tomorrowOf(now);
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

/** The same for every month (YYYY-MM) until today in which something was paid. */
export async function loansByMonth(
  organizationId: string,
  mortgages: MortgageRow[],
  now: Date,
  client: PrismaClient = db,
): Promise<Map<string, Record<string, Cents>>> {
  const byProperty = Map.groupBy(mortgages, ({ propertyId }) => propertyId);
  if (!byProperty.size) return new Map();
  const begin = await recordsBegin(organizationId, [...byProperty.keys()], client);
  const tomorrow = tomorrowOf(now);
  return new Map(
    [...byProperty].map(([id, loans]) => {
      const paid: Record<string, Cents> = {};
      for (let month = monthKey(begin.get(id)!); monthStart(month) < tomorrow;) {
        const next = monthStart(addMonths(month, 1));
        const due = paymentsDue(loans, monthStart(month), next < tomorrow ? next : tomorrow);
        if (due.length) paid[month] = due.reduce((sum, cents) => sum + cents, 0);
        month = addMonths(month, 1);
      }
      return [id, paid];
    }),
  );
}

/** Adds a mortgage, or puts right what was entered about one. */
export async function saveMortgage(
  organizationId: string,
  mortgageId: string | null,
  propertyId: string,
  { monthlyCents, firstPaymentOn, lastPaymentOn, lender, amountCents, rate }: MortgageInput,
  client: PrismaClient = db,
): Promise<void> {
  const data = {
    lender,
    monthlyPayment: centsToDecimal(monthlyCents),
    firstPaymentOn,
    lastPaymentOn,
    loanAmount: amountCents && centsToDecimal(amountCents),
    interestRate: rate,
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
