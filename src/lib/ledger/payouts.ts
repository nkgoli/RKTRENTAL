import type { Payout, PrismaClient } from '@prisma/client';
import { db } from '@/lib/db/client';
import { centsToDecimal, toCents, type Cents, type PaidWithName } from './core';
import type { PayoutInput } from './payment-input';

/** Payouts to owners that a manager made themselves: written down, put right, or taken off again. */

/** What a manager can do something about. */
export class PayoutError extends Error {}

/** Whoever pays the owner. A provider's own payouts can't be changed: that money has moved. */
export const BY_HAND = 'manual';

/** A payout as the browser gets it. */
export type SentPayout = {
  id: string;
  propertyId: string;
  propertyName: string;
  /** YYYY-MM: the month whose rent it is from. */
  month: string;
  amountCents: Cents;
  /** What was kept of the money, for a fee or for costs. */
  keptCents: Cents;
  /** YYYY-MM-DD. Null when it was only marked as sent: then it was on the day of that. */
  sentOn: string | null;
  recordedAt: string;
  paidWith: PaidWithName | null;
  checkNumber: string | null;
  note: string | null;
  status: string;
  byHand: boolean;
};

const dayOf = ({ sentOn, recordedAt }: SentPayout) => sentOn ?? recordedAt.slice(0, 10);

/** What was sent of a month's rent, the latest first. */
export async function sentPayouts(
  organizationId: string,
  month: string,
  { propertyId }: { propertyId?: string } = {},
  client: PrismaClient = db,
): Promise<SentPayout[]> {
  const rows = await client.payout.findMany({
    where: { organizationId, month, propertyId: propertyId ?? { not: null } },
    include: { property: { select: { name: true } } },
  });
  return rows
    .map((row) => ({
      id: row.id,
      propertyId: row.propertyId!,
      propertyName: row.property!.name,
      month,
      amountCents: toCents(row.amount),
      keptCents: toCents(row.keptAmount),
      sentOn: row.sentOn?.toISOString().slice(0, 10) ?? null,
      recordedAt: row.createdAt.toISOString(),
      paidWith: row.paidWith,
      checkNumber: row.checkNumber,
      note: row.note,
      status: row.status,
      byHand: row.provider === BY_HAND,
    }))
    .toSorted(
      (a, b) =>
        dayOf(b).localeCompare(dayOf(a)) ||
        a.propertyName.localeCompare(b.propertyName) ||
        b.recordedAt.localeCompare(a.recordedAt),
    );
}

const columns = ({ amountCents, keptCents, ...input }: PayoutInput) => ({
  ...input,
  amount: centsToDecimal(amountCents),
  keptAmount: centsToDecimal(keptCents),
});

async function assertProperty(organizationId: string, id: string, client: PrismaClient) {
  const property = await client.property.findFirst({
    where: { id, organizationId },
    select: { id: true },
  });
  if (!property) throw new PayoutError('This property was removed.');
}

const isTheSame = (row: Payout, { amountCents, keptCents }: PayoutInput) =>
  toCents(row.amount) === amountCents && toCents(row.keptAmount) === keptCents;

/** Writes down a payout. The key stands for one opening of the form: saved twice, it is one payout. */
export async function recordPayout(
  organizationId: string,
  key: string,
  input: PayoutInput,
  client: PrismaClient = db,
): Promise<void> {
  const providerReference = `manual:payout:${organizationId}:${key}`;
  await assertProperty(organizationId, input.propertyId, client);
  const { count } = await client.payout.createMany({
    data: {
      ...columns(input),
      organizationId,
      provider: BY_HAND,
      providerReference,
      status: 'paid',
    },
    skipDuplicates: true,
  });
  if (count) return;
  const saved = await client.payout.findUnique({ where: { providerReference } });
  if (!saved || !isTheSame(saved, input))
    throw new PayoutError('This payout is saved already. Close this to see it.');
}

/** Puts right what was written down, also for one that was only marked as sent. */
export async function changePayout(
  organizationId: string,
  id: string,
  input: PayoutInput,
  client: PrismaClient = db,
): Promise<void> {
  await assertProperty(organizationId, input.propertyId, client);
  const { count } = await client.payout.updateMany({
    where: { id, organizationId, provider: BY_HAND },
    // It no longer stands for the amount that was marked as sent, so that can be sent once more.
    data: { ...columns(input), providerReference: `manual:payout:${organizationId}:${id}` },
  });
  if (!count) throw new PayoutError('This payout was removed.');
}

/** The money waits for the owner again. */
export async function removePayout(
  organizationId: string,
  id: string,
  client: PrismaClient = db,
): Promise<void> {
  await client.payout.deleteMany({ where: { id, organizationId, provider: BY_HAND } });
}
