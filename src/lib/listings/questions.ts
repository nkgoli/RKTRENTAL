import type { PrismaClient } from '@prisma/client';
import { db } from '@/lib/db/client';
import { lock } from '@/lib/ledger/store';
import { dayIn } from '@/lib/reader-day';
import type { Asking } from './ask';
import { ListingError } from './core';
import type { OpenHome } from './offered';

/** What people want to know about a home that is offered. */

const DAY_MS = 86_400_000;
/** More than these in a day don't come from people who look for a home. */
const MOST_A_DAY = 40;
const MOST_OF_ONE = 5;

type Options = { client?: PrismaClient; now?: Date };

/** Keeps a question and says its id. Null when they asked just that a moment ago. */
export async function askQuestion(
  { id: listingId, organizationId }: OpenHome['listing'],
  { name, email, phone, text }: Asking,
  { client = db, now = new Date() }: Options = {},
): Promise<string | null> {
  return client.$transaction(async (tx) => {
    await lock(tx, `listing-questions:${listingId}`);
    const today = await tx.listingQuestion.findMany({
      where: { listingId, createdAt: { gt: new Date(now.getTime() - DAY_MS) } },
      select: { email: true, text: true },
    });
    const own = today.filter((other) => other.email === email);
    if (own.some((other) => other.text === text)) return null;
    if (today.length >= MOST_A_DAY || own.length >= MOST_OF_ONE)
      throw new ListingError('That’s too many questions for one day. Try again tomorrow.');
    const { id } = await tx.listingQuestion.create({
      data: { organizationId, listingId, name, email, phone: phone || null, text, createdAt: now },
    });
    return id;
  });
}

export type Question = {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  text: string;
  /** The day they asked. */
  asked: string;
  answered: boolean;
};

/** Of those that were answered, only the last ones are still of interest. */
const ANSWERED = 5;

/** What was asked about each of these homes, by its id. The ones that wait come first. */
export async function questionsOn(
  organizationId: string,
  unitIds: string[],
  /** From when on a home has been free. */
  since: (unitId: string) => Date,
  client: PrismaClient = db,
  /** Of whoever reads them. */
  zone?: string,
): Promise<Map<string, Question[]>> {
  const rows = await client.listingQuestion.findMany({
    where: { organizationId, listing: { unitId: { in: unitIds } } },
    include: { listing: { select: { unitId: true } } },
    orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
  });
  const homes = Map.groupBy(
    rows.filter(({ createdAt, listing }) => createdAt >= since(listing.unitId)),
    ({ listing }) => listing.unitId,
  );
  return new Map(
    [...homes].map(([unitId, asked]): [string, Question[]] => {
      const wait = asked.filter(({ answeredAt }) => !answeredAt).reverse();
      const over = asked.filter(({ answeredAt }) => answeredAt).slice(0, ANSWERED);
      return [
        unitId,
        [...wait, ...over].map(({ id, name, email, phone, text, createdAt, answeredAt }) => ({
          ...{ id, name, email, phone, text },
          asked: dayIn(zone, createdAt),
          answered: answeredAt !== null,
        })),
      ];
    }),
  );
}

/** Whoever asked has their answer, or not after all. */
export async function markAnswered(
  organizationId: string,
  id: string,
  answered: boolean,
  { client = db, now = new Date() }: Options = {},
): Promise<void> {
  const { count } = await client.listingQuestion.updateMany({
    where: { id, organizationId },
    data: { answeredAt: answered ? now : null },
  });
  if (!count) throw new ListingError('Question not found.');
}

export async function removeQuestion(
  organizationId: string,
  id: string,
  client: PrismaClient = db,
): Promise<void> {
  await client.listingQuestion.deleteMany({ where: { id, organizationId } });
}
