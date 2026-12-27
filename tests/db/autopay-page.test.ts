import type { PrismaClient } from '@prisma/client';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadAutopay } from '@/lib/autopay/load';
import { setAutopay, type AutopayError } from '@/lib/autopay/settings';
import { connect } from '@/lib/db/connect';
import { loadTenantPayView, payRent, rentState } from '@/lib/tenant-pay';
import { agreed, at, autopayLandlord, due, RENT } from './autopay-landlord';
import { d } from './landlord';
import { rolledBack } from './rolled-back';

const day = (date: Date) => date.toISOString().slice(0, 10);

async function landlord(client: PrismaClient) {
  const h = await autopayLandlord(client);
  const { organizationId } = h;
  /** The homes of one tenant as their pages see them, and the first of these alone. */
  const homes = (tenantId: string, now: Date) =>
    loadAutopay(organizationId, tenantId, now, { client, provider: h.provider });
  const home = async (tenantId: string, now: Date) => (await homes(tenantId, now))[0];
  const view = async (tenantId: string, now: Date) =>
    (await loadTenantPayView(organizationId, tenantId, now, client))!;
  /** Somebody who lives with them. */
  const roommate = async (leaseId: string, name: string) => {
    const tenantId = await h.tenant(name);
    await client.leaseTenant.create({ data: { organizationId, leaseId, tenantId } });
    return tenantId;
  };
  return { ...h, homes, home, view, roommate };
}
type View = Awaited<ReturnType<Awaited<ReturnType<typeof landlord>>['view']>>;
/** What a page says: how it stands, what is asked for, what could be paid by hand, and who pays next. */
const seen = (view: View, now: Date) => ({
  title: rentState(view, now).title,
  asks: view.amountDue.totalDueCents,
  open: view.open.totalDueCents,
  next: view.autopay.next.map(({ who, cents, on }) => [who, cents, day(on)]),
});

describe.skipIf(process.env.RUN_DB_INTEGRATION !== '1')('what tenants see of autopay', () => {
  const prisma = connect();
  beforeEach(() => vi.stubEnv('ROCKETRENTAL_SANDBOX', 'true'));
  afterEach(() => vi.unstubAllEnvs());
  afterAll(() => prisma.$disconnect());

  it('the first payment for each day it can be taken on, before they have it', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlord(client);
      const lease = await h.lease();
      const off = await h.home(lease.tenantId, agreed);
      expect(off).toMatchObject({
        unitId: lease.unitId,
        leaseId: lease.id,
        rentCents: RENT,
        people: 1,
        on: null,
        others: { cents: 0, all: false },
        planned: [],
      });
      expect(off.first.map(({ daysBefore, on, cents }) => [daysBefore, day(on), cents])).toEqual([
        [0, '2027-01-01', RENT],
        [1, '2026-12-31', RENT],
        [3, '2026-12-29', RENT],
        [5, '2026-12-27', RENT],
      ]);
      // Two days before it is due, three days early means today.
      const late = await h.home(lease.tenantId, at('12-30T18:00'));
      expect(late.first.map(({ on }) => day(on))).toEqual([
        '2027-01-01',
        '2026-12-31',
        '2026-12-30',
        '2026-12-30',
      ]);
      // Nobody without a lease, and nothing after its last month.
      expect(await h.homes(await h.tenant(), agreed)).toEqual([]);
      const short = await h.lease({ endDate: d('2026-12-31'), term: 'FIXED' });
      expect((await h.home(short.tenantId, agreed)).first).toEqual([]);
    }));

  it('that rent it is going to pay isn’t asked for, and can still be paid by hand', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlord(client);
      const lease = await h.lease();
      const { tenantId } = lease;
      const before = await h.view(tenantId, agreed);
      expect(seen(before, agreed)).toEqual({
        title: 'December is paid',
        asks: RENT,
        open: RENT,
        next: [],
      });
      await h.autopay(lease, { daysBefore: 1 });
      const view = await h.view(tenantId, agreed);
      expect(seen(view, agreed)).toEqual({
        title: 'December is paid',
        asks: 0,
        open: RENT,
        next: [[null, RENT, '2026-12-31']],
      });
      expect(view.autopay).toMatchObject({ covers: true, failed: false });
      expect(view.autopay.homes[0].on).toMatchObject({ daysBefore: 1, wantedCents: null });
      // Somebody who opened the page before that can still pay what it asked for.
      expect(view.asked).toBe(before.asked);
      const paid = await payRent(
        {
          organizationId: h.organizationId,
          tenantId,
          leaseId: lease.id,
          asked: view.asked,
          amountCents: RENT,
          paymentMethodId: await h.method(tenantId),
        },
        { client, provider: h.provider, now: agreed },
      );
      expect(paid.status).toBe('SUCCEEDED');
      expect(seen(await h.view(tenantId, agreed), agreed)).toEqual({
        title: 'January is paid',
        asks: 0,
        open: 0,
        // The next one that it pays by itself, before the ledger has it.
        next: [[null, RENT, '2027-01-31']],
      });
      expect(await h.round(at('12-31T15:00'))).toBe(0);
    }));

  it('a part of it, and what roommates pay of the same rent', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlord(client);
      const lease = await h.lease();
      const casey = await h.roommate(lease.id, 'Casey Lee');
      await h.autopay(lease, { share: '1000.00', upTo: '1000.00' });
      // Alex has done their part, and Casey is asked for what is left.
      expect(seen(await h.view(lease.tenantId, agreed), agreed)).toMatchObject({
        asks: 85_000,
        open: RENT,
        next: [[null, 100_000, '2027-01-01']],
      });
      const other = await h.home(casey, agreed);
      expect(other).toMatchObject({ on: null, people: 2, others: { cents: 100_000, all: false } });
      expect(other.first[0].cents).toBe(85_000);
      const alex = (await client.tenant.findUniqueOrThrow({ where: { id: lease.tenantId } })).name;
      expect(other.planned.map(({ who }) => who)[0]).toBe(alex.split(' ')[0]);

      await h.autopay({ ...lease, tenantId: casey }, { daysBefore: 3 });
      const both = await h.view(casey, agreed);
      // Their own payment comes first, although nobody is asked for anything any more.
      expect(seen(both, agreed)).toMatchObject({ asks: 0, open: RENT });
      expect(both.autopay.next.map(({ who, cents }) => [who === null, cents])).toEqual([
        [true, 85_000],
        [false, 100_000],
      ]);
      expect((await h.home(lease.tenantId, agreed)).others).toEqual({ cents: 0, all: true });
      const all = setAutopay(
        { organizationId: h.organizationId, tenantId: lease.tenantId, name: 'Alex' },
        {
          unitId: lease.unitId,
          daysBefore: 0,
          shareCents: null,
          rentCents: RENT,
          paymentMethodId: await h.method(lease.tenantId),
        },
        { client, now: agreed, provider: h.provider },
      );
      await expect(all).rejects.toMatchObject({
        problem: 'roommate',
      } satisfies Partial<AutopayError>);
      expect(await h.paid(lease.id)).toEqual([]);
      expect(await h.round(due)).toBe(2);
      expect(await h.open(lease.id)).toBe(0);
    }));

  it('that it didn’t go through, until the rent is paid in another way', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlord(client);
      const lease = await h.lease();
      await h.autopay(lease, { token: 'pm_declined' });
      await h.round();
      const now = at('01-02T18:00');
      const view = await h.view(lease.tenantId, now);
      expect(seen(view, now)).toMatchObject({ title: 'January is due', asks: RENT, open: RENT });
      expect(view.autopay.failed).toBe(true);
      expect(view.autopay.homes[0].on!.failed.map(day)).toEqual(['2027-01-01']);
      // February's isn't a promise about January's.
      expect(view.autopay.covers).toBe(false);
      await h.pay(lease.id, '1850.00', '2027-01-03');
      const later = await h.view(lease.tenantId, at('01-03T18:00'));
      expect(later.autopay).toMatchObject({ failed: false, covers: true });
    }));

  it('what it pays of a later rent, while an earlier one is late', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlord(client);
      const now = at('01-05T18:00');
      // Rent is due on the 23rd, and December's isn't there.
      const lease = await h.lease({ startDate: d('2026-12-23'), rentDueDay: 23 });
      await h.view(lease.tenantId, at('12-23T18:00'));
      const before = await h.view(lease.tenantId, now);
      expect(seen(before, now)).toEqual({
        title: 'December is late',
        asks: RENT,
        open: 2 * RENT,
        next: [],
      });
      expect(before.later).toEqual([{ dueDate: d('2027-01-23'), cents: RENT }]);
      await h.autopay(lease, { since: now, agreedAt: now });
      const view = await h.view(lease.tenantId, now);
      expect(seen(view, now)).toEqual({
        title: 'December is late',
        asks: RENT,
        open: 2 * RENT,
        next: [[null, RENT, '2027-01-23']],
      });
      expect(view.autopay.covers).toBe(false);
      // That it is going to be paid says when it is due.
      expect(view.later).toEqual([]);
      expect(view.amountDue.lines.map(({ dueDate }) => day(dueDate))).toEqual(['2026-12-23']);
      // What it pays for another home is for that one.
      const other = await h.lease({ startDate: d('2027-01-23'), rentDueDay: 23 });
      const { organizationId } = h;
      await client.leaseTenant.create({
        data: { organizationId, leaseId: other.id, tenantId: lease.tenantId },
      });
      const { unitId } = other;
      await client.autopay.updateMany({ where: { tenantId: lease.tenantId }, data: { unitId } });
      const both = await h.view(lease.tenantId, now);
      expect(both.autopay.next).toMatchObject([{ leaseId: other.id, cents: RENT }]);
      expect(both.leaseId).toBe(lease.id);
      expect(both.later).toEqual(before.later);
    }));

  it('the rent and not what is due after it, while a fee is open', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlord(client);
      const { organizationId } = h;
      const lease = await h.lease();
      await h.autopay(lease);
      const now = at('12-30T18:00');
      await h.view(lease.tenantId, now);
      const owe = (kind: 'LATE_FEE' | 'OTHER', amount: string, dueDate: Date) =>
        client.charge.create({
          data: {
            ...{ organizationId, leaseId: lease.id, kind, amount, dueDate },
            description: `${kind} ${amount}`,
          },
        });
      await owe('LATE_FEE', '75.00', d('2026-12-07'));
      await owe('OTHER', '40.00', d('2027-01-10'));
      const view = await h.view(lease.tenantId, now);
      expect(seen(view, now)).toMatchObject({
        asks: 7_500,
        open: RENT + 11_500,
        next: [[null, RENT, '2027-01-01']],
      });
      expect(view.later).toEqual([{ dueDate: d('2027-01-10'), cents: 4_000 }]);
    }));

  it('what it would be once they agree to the higher rent', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlord(client);
      const own = await h.lease({ endDate: d('2026-12-31'), term: 'FIXED' });
      const { unitId, tenantId } = own;
      const next = await h.lease({
        ...{ unitId, tenantId },
        startDate: d('2027-01-01'),
        endDate: d('2027-12-31'),
        monthlyRent: '1950.00',
      });
      await h.autopay(own);
      const home = await h.home(tenantId, at('12-20T18:00'));
      expect(home).toMatchObject({ leaseIds: [own.id, next.id], rentCents: 195_000 });
      expect(home.on).toMatchObject({
        upToCents: RENT,
        next: { dueDate: d('2027-01-01'), cents: RENT },
        wantedCents: 195_000,
      });
      // What they could agree to now has no such limit.
      expect(home.first[0]).toMatchObject({ cents: 195_000, monthlyCents: 195_000 });
      const view = await h.view(tenantId, due);
      expect(seen(view, due)).toMatchObject({ asks: 10_000, open: 195_000 });
    }));

  it('each home alone, where they rent two', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlord(client);
      const [one, two] = [await h.lease(), await h.lease()];
      await client.leaseTenant.create({
        data: { organizationId: h.organizationId, leaseId: two.id, tenantId: one.tenantId },
      });
      await h.autopay(one);
      const homes = await h.homes(one.tenantId, agreed);
      expect(homes.map(({ unitId, on }) => [unitId, on !== null]).sort()).toEqual(
        [
          [one.unitId, true],
          [two.unitId, false],
        ].sort(),
      );
      expect(homes.find(({ unitId }) => unitId === two.unitId)!.planned).toEqual([]);
    }));

  it('that it is paused while payments aren’t connected', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlord(client);
      const lease = await h.lease();
      await h.autopay(lease);
      vi.stubEnv('ROCKETRENTAL_SANDBOX', 'false');
      vi.stubEnv('STRIPE_SECRET_KEY', '');
      const view = await h.view(lease.tenantId, agreed);
      expect(view.autopay.homes[0]).toMatchObject({
        on: { paused: true, next: null },
        planned: [],
        first: [],
      });
      // So their rent is asked for again.
      expect(seen(view, agreed)).toMatchObject({ asks: RENT, open: RENT, next: [] });
    }));
});
