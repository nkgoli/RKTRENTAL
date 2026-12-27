import type { Prisma, PrismaClient } from '@prisma/client';
import { db } from '@/lib/db/client';
import { LeaseServiceError } from './error';
import { recordLeaseEvents } from './events';
import { loadStay } from './tenancy';

/**
 * What a landlord has otherwise for the people of one lease than for everybody: no late fees that the
 * app adds by itself, or no online payments, as before an eviction. It goes on with each lease that
 * renews it.
 */

type Tx = Prisma.TransactionClient;
type Editor = { organizationId: string; name: string };
type Options = { client?: PrismaClient; now?: Date };

/** A lease begins: what was set for the same people under the one before it goes on here. */
export async function keepSettings(tx: Tx, organizationId: string, leaseId: string): Promise<void> {
  const stay = await loadStay(tx, organizationId, leaseId);
  const before = stay[stay.findIndex(({ id }) => id === leaseId) - 1];
  if (!before) return;
  const data = await tx.lease.findUniqueOrThrow({
    where: { id: before.id },
    select: { lateFeesOff: true, lateFeesFrom: true, onlineOff: true },
  });
  await tx.lease.update({ where: { id: leaseId }, data });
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
