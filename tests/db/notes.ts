import type { Prisma, PrismaClient } from '@prisma/client';
import { readFileSync } from 'node:fs';
import { expect } from 'vitest';

/** How the notes of before the areas were told apart, when each had to say whose news it is. */
const migration = readFileSync('prisma/migrations/20261227180000_team/migration.sql', 'utf8');
const aboutMoney = new RegExp(
  [
    /"message" ~ '([^']+)'/.exec(migration)![1],
    ' added: \\$',
    '^(Automatic late fees|Online payments) turned ',
    '^Autopay of .+ turned off$',
  ].join('|'),
);

/**
 * What stands in the history of leases, oldest first. What is said about money has to be kept for
 * those who keep the books, and everything else for whoever works with the lease.
 */
export async function notesOn(client: PrismaClient, where: Prisma.LeaseEventWhereInput) {
  const events = await client.leaseEvent.findMany({
    where,
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });
  expect(events.map(({ message, area }) => ({ message, area }))).toEqual(
    events.map(({ kind, message }) => ({
      message,
      area: kind === 'NOTE' && aboutMoney.test(message ?? '') ? 'MONEY' : null,
    })),
  );
  return events;
}
