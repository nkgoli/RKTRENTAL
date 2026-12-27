import { Prisma, type PrismaClient } from '@prisma/client';
import { db } from '@/lib/db/client';
import { isSigned } from '@/lib/esign/types';
import { refreshLeaseTerms } from '@/lib/lease-create/lease-terms';
import { centsToDecimal } from '@/lib/ledger/core';
import { rentToday } from '@/lib/ledger/steps';
import { homeLeases, ONE_AT_A_TIME, rentSchedule } from '@/lib/ledger/store';
import { agreementText } from './core';
import { lockUnit } from './service';
import { keepSignatures } from './terms';

/**
 * What a lease asks for today stands beside what that changes to, and is what lists and letters read.
 * On the day another rent or due day begins, it follows.
 */

const found = {
  include: { unit: { select: { leases: homeLeases } } },
  omit: agreementText,
} satisfies Omit<Prisma.LeaseFindManyArgs, 'where'>;

/** The columns by what counts on a day, if they say something else. */
function outOfDate(lease: Prisma.LeaseGetPayload<typeof found>, now: Date) {
  const schedule = rentSchedule(lease);
  const { rentCents, dueDay } = rentToday(schedule, now);
  return rentCents === schedule.monthlyRentCents && dueDay === schedule.rentDueDay
    ? null
    : { monthlyRent: centsToDecimal(rentCents), rentDueDay: dueDay };
}

/** Lets every change begin whose day has come, for one landlord or for all of them. */
export async function beginRentChanges({
  organizationId,
  client = db,
  now = new Date(),
}: { organizationId?: string; client?: PrismaClient; now?: Date } = {}): Promise<void> {
  const where = {
    organizationId,
    status: 'ACTIVE',
    rentSteps: { not: Prisma.DbNull },
  } satisfies Prisma.LeaseWhereInput;
  const leases = await client.lease.findMany({ where, ...found, orderBy: { id: 'asc' } });
  const due = leases.filter((lease) => outOfDate(lease, now));
  for (const { id, organizationId: owner, unitId } of due)
    try {
      await client.$transaction(async (tx) => {
        await lockUnit(tx, owner, unitId);
        const lease = await tx.lease.findFirst({ where: { ...where, id }, ...found });
        const data = lease && outOfDate(lease, now);
        if (!data) return;
        // Both sides knew of it before, so what they signed stands. What is out to be signed says the
        // rent of yesterday: it is voided, and can be sent again.
        const stands = isSigned(lease.eSignStatus ?? '');
        if (stands) await keepSignatures(tx, true);
        await tx.lease.update({ where: { id }, data });
        if (stands) await keepSignatures(tx, false);
        else await refreshLeaseTerms(tx, owner, id);
      }, ONE_AT_A_TIME);
    } catch (error) {
      // It is tried again; the others don't wait for it.
      console.error('Another rent could not begin', error);
    }
}
