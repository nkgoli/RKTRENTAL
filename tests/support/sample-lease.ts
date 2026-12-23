import { PrismaClient } from '@prisma/client';
import { sampleDays } from '../../prisma/sample-days';

/** The months around this one. */
export const days = sampleDays(new Date());

/** The sample tenant's lease. Its days follow the day that the sample data was made on. */
export async function sampleLease() {
  const prisma = new PrismaClient();
  const { startDate, endDate } = await prisma.lease
    .findUniqueOrThrow({ where: { id: 'seed-lease-maple-11' } })
    .finally(() => prisma.$disconnect());
  return {
    startDate,
    endDate,
    signedOn: days.before(startDate, 7),
    nextStart: days.before(endDate, -1),
  };
}

/** Takes back the payments, late fees and next rents that a test added to the sample leases. */
export async function undoSamplePayments() {
  const prisma = new PrismaClient();
  const leaseId = { startsWith: 'seed-lease-' };
  await prisma.payment.deleteMany({
    where: { leaseId, NOT: { id: { startsWith: 'seed-payment-' } } },
  });
  await prisma.charge.deleteMany({
    where: { leaseId, NOT: { id: { startsWith: 'seed-charge-' } } },
  });
  await prisma.$disconnect();
}

const written = (month: 'short' | 'long') => (date: Date) =>
  date.toLocaleDateString('en-US', { month, day: 'numeric', year: 'numeric', timeZone: 'UTC' });
/** "Jan 5, 2027" */
export const shortDate = written('short');
/** "January 5, 2027" */
export const longDate = written('long');
/** What a date field holds. */
export const inputDate = (date: Date) => date.toISOString().slice(0, 10);
/** "January" */
export const monthName = (date: Date) =>
  date.toLocaleDateString('en-US', { month: 'long', timeZone: 'UTC' });
