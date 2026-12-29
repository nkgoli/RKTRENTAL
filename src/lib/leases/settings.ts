import type { Prisma, PrismaClient } from '@prisma/client';
import { db } from '@/lib/db/client';
import { storedDraft } from '@/lib/lease-create/lease-terms';
import { readExtras, rentTerms } from '@/lib/ledger/core';
import { goingOn } from '@/lib/ledger/extras';
import { extrasColumn } from '@/lib/ledger/store';
import { LeaseServiceError } from './error';
import { recordLeaseEvents } from './events';
import { loadStay } from './tenancy';

/**
 * What a landlord has otherwise for the people of one lease than for everybody: no late fees that the
 * app adds by itself, or no online payments, as before an eviction. It goes on with each lease that
 * renews it, and so does what they are charged with the rent, like parking (`extras.ts`). A lease that
 * was written here says that itself.
 */

type Tx = Prisma.TransactionClient;
type Editor = { organizationId: string; name: string };
type Options = { client?: PrismaClient; now?: Date };

/** A lease begins: what was set for the same people under the one before it goes on here. */
export async function keepSettings(tx: Tx, organizationId: string, leaseId: string): Promise<void> {
  const stay = await loadStay(tx, organizationId, leaseId);
  const own = stay.findIndex(({ id }) => id === leaseId);
  const before = stay[own - 1];
  if (!before) return;
  const { rentExtras, ...data } = await tx.lease.findUniqueOrThrow({
    where: { id: before.id },
    select: { lateFeesOff: true, lateFeesFrom: true, onlineOff: true, rentExtras: true },
  });
  const lease = await tx.lease.findUniqueOrThrow({
    where: { id: leaseId },
    select: {
      startDate: true,
      monthlyRent: true,
      rentDueDay: true,
      rentSteps: true,
      rentExtras: true,
      termsSnapshot: true,
      draft: { select: { data: true } },
    },
  });
  const extras = storedDraft(lease)
    ? readExtras(lease.rentExtras)
    : goingOn({ ...rentTerms(lease), startDate: lease.startDate }, readExtras(rentExtras));
  await tx.lease.update({ where: { id: leaseId }, data: { ...data, ...extrasColumn(extras) } });
}

/** Changes a lease, and those after it for the same people. Each says so, unless it was so already. */
async function change(
  { organizationId, name }: Editor,
  leaseId: string,
  message: string,
  was: Prisma.LeaseWhereInput,
  data: Prisma.LeaseUpdateManyMutationInput,
  { client = db }: Options,
): Promise<void> {
  await client.$transaction(async (tx) => {
    const lease = await tx.lease.findFirst({
      where: { id: leaseId, organizationId, status: { not: 'DRAFT' } },
      select: { unitId: true },
    });
    if (!lease) throw new LeaseServiceError('Lease not found.');
    // One that begins at the same moment waits, and takes it from here.
    await tx.$queryRaw`SELECT "id" FROM "Unit" WHERE "id" = ${lease.unitId} FOR UPDATE`;
    const stay = await loadStay(tx, organizationId, leaseId);
    const from = stay.findIndex(({ id }) => id === leaseId);
    // One that was called off before its first day is nobody's.
    const ids = from < 0 ? [leaseId] : stay.slice(from).map(({ id }) => id);
    for (const id of ids) {
      const { count } = await tx.lease.updateMany({ where: { id, ...was }, data });
      if (count)
        await recordLeaseEvents(tx, organizationId, id, [
          { kind: 'NOTE', area: 'MONEY', actorName: name, message },
        ]);
    }
  });
}

/** Whether the app adds late fees on a lease. Turned on again, it is for rent that turns late from now on. */
export const setLateFeesFor = (
  editor: Editor,
  leaseId: string,
  on: boolean,
  options: Options = {},
): Promise<void> =>
  change(
    editor,
    leaseId,
    `Automatic late fees turned ${on ? 'on' : 'off'}`,
    { lateFeesOff: on },
    on ? { lateFeesOff: false, lateFeesFrom: options.now ?? new Date() } : { lateFeesOff: true },
    options,
  );

/** Whether its tenants can pay online. What is on its way by then still arrives. */
export const setOnlineFor = (
  editor: Editor,
  leaseId: string,
  on: boolean,
  options: Options = {},
): Promise<void> =>
  change(
    editor,
    leaseId,
    `Online payments turned ${on ? 'on' : 'off'}`,
    { onlineOff: on },
    { onlineOff: !on },
    options,
  );
