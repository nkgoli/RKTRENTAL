import type { PrismaClient } from '@prisma/client';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { forMonth, inShort, tenantAutopays } from '@/lib/autopay/office';
import { stopAutopay } from '@/lib/autopay/settings';
import { connect } from '@/lib/db/connect';
import { loadHomes } from '@/lib/homes/load';
import { allHomes } from '@/lib/homes/look';
import { organizationTenants } from '@/lib/tenants/queries';
import { manager } from '../support/team';
import { agreed, at, autopayLandlord, due, RENT } from './autopay-landlord';
import { d } from './landlord';
import { rolledBack } from './rolled-back';

const day = (date: Date) => date.toISOString().slice(0, 10);

async function landlord(client: PrismaClient) {
  const h = await autopayLandlord(client);
  const { organizationId, provider } = h;
  const all = (now: Date, leaseIds?: string[]) =>
    tenantAutopays(organizationId, now, { client, provider, leaseIds });
  /** Of one person: what it takes next, what it couldn't get, and both in short. */
  const seen = async (tenantId: string, now: Date) => {
    const one = (await all(now)).find((each) => each.tenantId === tenantId)!;
    return {
      next: one.next.map(({ leaseId, on, dueDate, cents }) => [
        leaseId,
        day(on),
        day(dueDate),
        cents,
      ]),
      failed: one.failed.map(({ leaseId, dueDate }) => [leaseId, day(dueDate)]),
      short: inShort(one),
    };
  };
  const stop = ({ tenantId, unitId }: { tenantId: string; unitId: string }) =>
    stopAutopay({ organizationId, tenantId, name: 'Alex Rivera' }, unitId, { client, now: agreed });
  return { ...h, all, seen, stop };
}

describe.skipIf(process.env.RUN_DB_INTEGRATION !== '1')('what managers see of autopay', () => {
  const prisma = connect();
  beforeEach(() => vi.stubEnv('ROCKETRENTAL_SANDBOX', 'true'));
  afterEach(() => vi.unstubAllEnvs());
  afterAll(() => prisma.$disconnect());

  it('whose rent pays itself, how much and when', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlord(client);
      const [lease, other] = [await h.lease(), await h.lease()];
      expect(await h.all(agreed)).toEqual([]);
      await h.autopay(lease, { daysBefore: 3 });
      const autopays = await h.all(agreed);
      expect(autopays.map(({ tenantId, unitId }) => [tenantId, unitId])).toEqual([
        [lease.tenantId, lease.unitId],
      ]);
      expect(await h.seen(lease.tenantId, agreed)).toEqual({
        next: [
          [lease.id, '2026-12-29', '2027-01-01', RENT],
          [lease.id, '2027-01-29', '2027-02-01', RENT],
        ],
        failed: [],
        short: { person: lease.tenantId, next: { on: '2026-12-29', cents: RENT }, trouble: null },
      });
      // On the list of a month: the day on which that month's rent is taken.
      const list = (month: string, leaseId = lease.id) => forMonth(autopays, leaseId, month);
      expect(day(list('2027-01') as Date)).toBe('2026-12-29');
      expect([list('2026-12'), list('2027-03'), list('2027-01', other.id)]).toEqual([
        null,
        null,
        null,
      ]);
      expect(await h.all(agreed, [other.id])).toEqual([]);
      expect(await h.all(agreed, [lease.id])).toEqual(autopays);
      // And nobody sees it at another landlord's.
      const elsewhere = await landlord(client);
      expect(await elsewhere.all(agreed)).toEqual([]);
      await h.stop(lease);
      expect(await h.all(agreed)).toEqual([]);
    }));

  it('what each roommate pays, and which of them is the first', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlord(client);
      const { organizationId } = h;
      const lease = await h.lease();
      const casey = await h.tenant('Casey Lee');
      await client.leaseTenant.create({
        data: { organizationId, leaseId: lease.id, tenantId: casey },
      });
      await h.autopay(lease);
      await h.autopay(
        { ...lease, tenantId: casey },
        { daysBefore: 5, share: '800.00', upTo: '800.00' },
      );
      const first = async (tenantId: string) => (await h.seen(tenantId, agreed)).short.next;
      expect(await first(casey)).toEqual({ on: '2026-12-27', cents: 80_000 });
      expect(await first(lease.tenantId)).toEqual({ on: '2027-01-01', cents: 105_000 });
      expect(day(forMonth(await h.all(agreed), lease.id, '2027-01') as Date)).toBe('2026-12-27');
      // In the panel of the home, in the order in which they are listed.
      const [home] = allHomes(await loadHomes(manager(organizationId), agreed, { client }));
      expect(home.autopay).toEqual(
        home.people.map(({ id }) =>
          id === casey
            ? { person: casey, next: { on: '2026-12-27', cents: 80_000 }, trouble: null }
            : { person: id, next: { on: '2027-01-01', cents: 105_000 }, trouble: null },
        ),
      );
      expect(home.people).toHaveLength(2);
    }));

  it('that it couldn’t get the rent, for as long as that is open', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlord(client);
      const lease = await h.lease();
      await h.autopay(lease, { token: 'pm_declined' });
      await h.round();
      const now = at('01-02T15:00');
      const next = [
        [lease.id, '2027-02-01', '2027-02-01', RENT],
        [lease.id, '2027-03-01', '2027-03-01', RENT],
      ];
      const failed = await h.seen(lease.tenantId, now);
      expect(failed).toMatchObject({
        next,
        failed: [[lease.id, '2027-01-01']],
        short: { trouble: 'failed' },
      });
      const list = async (month: string) => forMonth(await h.all(now), lease.id, month);
      expect(await list('2027-01')).toBe('failed');
      expect(day((await list('2027-02')) as Date)).toBe('2027-02-01');
      // A part of it doesn't settle that.
      await h.pay(lease.id, '850.00', '2027-01-02');
      expect(await list('2027-01')).toBe('failed');
      await h.pay(lease.id, '1000.00', '2027-01-02');
      expect(await h.seen(lease.tenantId, now)).toMatchObject({
        next,
        failed: [],
        short: { trouble: null },
      });
      expect(await list('2027-01')).toBeNull();
    }));

  it('one for the home, also where the next rent is on the next lease', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlord(client);
      const lease = await h.lease({ endDate: d('2026-12-31'), term: 'FIXED' });
      const { unitId, tenantId } = lease;
      await h.autopay(lease);
      const next = await h.lease({
        ...{ unitId, tenantId },
        startDate: d('2027-01-01'),
        endDate: d('2027-12-31'),
      });
      expect(await h.all(agreed)).toHaveLength(1);
      expect((await h.seen(tenantId, agreed)).next).toEqual([
        [next.id, '2027-01-01', '2027-01-01', RENT],
        [next.id, '2027-02-01', '2027-02-01', RENT],
      ]);
      expect(forMonth(await h.all(agreed), lease.id, '2027-01')).toBeNull();
      const home = async (now: Date) =>
        allHomes(await loadHomes(manager(h.organizationId), now, { client }))[0].autopay;
      const short = [{ person: tenantId, next: { on: '2027-01-01', cents: RENT }, trouble: null }];
      expect(await home(agreed)).toEqual(short);
      expect(await home(at('12-31T15:00'))).toEqual(short);
    }));

  it('that it is paused while payments aren’t connected', () =>
    rolledBack(prisma, async (client) => {
      vi.stubEnv('ROCKETRENTAL_SANDBOX', 'false');
      vi.stubEnv('STRIPE_SECRET_KEY', '');
      const h = await landlord(client);
      const lease = await h.lease();
      await h.autopay(lease);
      const [one] = await tenantAutopays(h.organizationId, due, { client });
      expect(one).toMatchObject({ next: [], failed: [], paused: true });
      expect(inShort(one)).toEqual({ person: lease.tenantId, next: null, trouble: 'paused' });
    }));

  it('who has set it up, in the list of how tenants pay', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlord(client);
      const lease = await h.lease();
      // Somebody with two homes, and autopay for one of them.
      const second = await h.lease({ tenantId: lease.tenantId });
      await h.autopay(lease);
      const rows = async () =>
        Object.fromEntries(
          (await organizationTenants(h.organizationId, client, agreed).setupRows()).map(
            ({ leaseId, autopay }) => [leaseId, autopay],
          ),
        );
      expect(await rows()).toEqual({ [lease.id]: true, [second.id]: false });
      await h.stop(lease);
      expect(await rows()).toEqual({ [lease.id]: false, [second.id]: false });
    }));
});
