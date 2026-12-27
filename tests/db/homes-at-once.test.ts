import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connect } from '@/lib/db/connect';
import { changeHome } from '@/lib/leases/home';
import { createLandlord, d } from './landlord';

/** Two people change homes at the same moment, each over a connection of their own. */
describe.skipIf(process.env.RUN_DB_INTEGRATION !== '1')('two moves at once (PostgreSQL)', () => {
  const [client, other] = [connect(), connect()];
  const now = new Date('2026-12-20T15:00:00Z');
  let h: Awaited<ReturnType<typeof createLandlord>>;

  beforeAll(async () => {
    h = await createLandlord(client, now);
  });
  afterAll(async () => {
    await client.organization.delete({ where: { id: h.organizationId } });
    await Promise.all([client.$disconnect(), other.$disconnect()]);
  });

  const lease = async (name: string) =>
    h.lease({
      ...{ startDate: d('2026-12-01'), endDate: d('2027-11-30'), eSignStatus: 'NOT_SENT' },
      tenantId: await h.tenant(name),
    });
  /** What both of them were answered, and the homes the leases are in then. */
  async function atOnce(...moves: { leaseId: string; unitId: string; swap?: string }[]) {
    const answers = await Promise.allSettled(
      moves.map(({ leaseId, unitId, swap }, index) =>
        changeHome(h.organizationId, leaseId, unitId, {
          ...{ client: [client, other][index], now, swap },
        }),
      ),
    );
    const leases = await client.lease.findMany({
      where: { id: { in: moves.map(({ leaseId }) => leaseId) } },
    });
    return {
      done: answers.filter(({ status }) => status === 'fulfilled').length,
      refused: answers.flatMap((one) => (one.status === 'rejected' ? one.reason.message : [])),
      homes: moves.map(({ leaseId }) => leases.find(({ id }) => id === leaseId)!.unitId),
    };
  }

  it('trade two homes once, whoever asks for it', async () => {
    for (let round = 0; round < 5; round++) {
      const [alex, kim] = [await lease('Alex Rivera'), await lease('Kim Lee')];
      const { homes, ...answers } = await atOnce(
        { leaseId: alex.id, unitId: kim.unitId, swap: kim.id },
        { leaseId: kim.id, unitId: alex.unitId, swap: alex.id },
      );
      expect(answers).toEqual({ done: 1, refused: ['This has changed. Reload the page.'] });
      expect(homes).toEqual([kim.unitId, alex.unitId]);
    }
  });

  it('put one of two leases into the empty home', async () => {
    for (let round = 0; round < 5; round++) {
      const [alex, kim] = [await lease('Alex Rivera'), await lease('Kim Lee')];
      const unitId = await h.home();
      const { done, refused, homes } = await atOnce(
        { leaseId: alex.id, unitId },
        { leaseId: kim.id, unitId },
      );
      const isAlex = homes[0] === unitId;
      expect([done, homes]).toEqual([1, isAlex ? [unitId, kim.unitId] : [alex.unitId, unitId]]);
      // The other one could trade with them by now, and nobody has been asked about that.
      expect(refused).toEqual(['This has changed. Reload the page.']);
    }
  });
});
