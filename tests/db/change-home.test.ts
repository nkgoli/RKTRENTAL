import { Prisma, type PrismaClient } from '@prisma/client';
import { afterAll, describe, expect, it } from 'vitest';
import { takeAutopay } from '@/lib/autopay/take';
import { connect } from '@/lib/db/connect';
import { closeLease } from '@/lib/leases/close';
import { reopenEnded } from '@/lib/leases/ended';
import { changeHome, homesToChoose, OwedElsewhere, type MoveOptions } from '@/lib/leases/home';
import { MockPaymentsProvider } from '@/lib/providers/mock';
import { copies } from './copies';
import { createLandlord, d } from './landlord';
import { notesOn } from './notes';
import { rolledBack } from './rolled-back';

const at = (day: string) => new Date(`${day}T15:00:00.000Z`);
const now = at('2027-03-10');
const BY = 'Jordan Mills';
type Terms = Partial<Prisma.LeaseUncheckedCreateInput>;
const YEAR: Terms = {
  ...{ startDate: d('2026-12-01'), endDate: d('2027-11-30'), term: 'FIXED' },
  ...{ monthlyRent: '1500.00', lateFee: '0', eSignStatus: 'NOT_SENT' },
};
const MONTHLY: Terms = {
  ...{ startDate: d('2026-10-01'), endDate: d('2026-10-31'), term: 'MONTHLY' },
  ...{ monthlyRent: '1400.00', lateFee: '0', eSignStatus: 'NOT_SENT' },
};
type Lease = { id: string; unitId: string; tenantId: string };

/** A lease that was entered for the wrong home goes to the right one. */
describe.skipIf(process.env.RUN_DB_INTEGRATION !== '1')('another home (PostgreSQL)', () => {
  const prisma = connect();
  afterAll(() => prisma.$disconnect());

  async function landlord(client: PrismaClient) {
    const h = await createLandlord(client, now);
    const { organizationId } = h;
    /** Homes are 101, 102… in the order a test asks for them. This one is free. */
    const vacant = async () => {
      const id = await h.home();
      await client.unit.update({ where: { id }, data: { status: 'VACANT' } });
      return id;
    };
    /** A year from December on at $1,500. */
    const year = async (name: string, terms: Terms & { tenantId?: string } = {}) =>
      h.lease({ ...YEAR, tenantId: terms.tenantId ?? (await h.tenant(name)), ...terms });
    /** From month to month since October at $1,400. */
    const monthly = (name: string, terms: Terms = {}) => year(name, { ...MONTHLY, ...terms });
    const post = async (...months: string[]) => {
      for (const month of months) await h.post(at(month));
    };
    /** The rent of October to March, as it comes month by month. */
    const posted = () =>
      post('2026-10-28', '2026-11-28', '2026-12-28', '2027-01-28', '2027-02-28', '2027-03-01');
    const read = (id: string) => client.lease.findUniqueOrThrow({ where: { id } });
    /** Who lives where, home by home. What isn't simply running is said. */
    const homes = async () =>
      (
        await client.unit.findMany({
          where: { organizationId },
          orderBy: { number: 'asc' },
          include: {
            leases: {
              orderBy: [{ startDate: 'asc' }, { id: 'asc' }],
              include: { tenants: { include: { tenant: true } } },
            },
          },
        })
      ).map(({ number, status, leases }) =>
        [
          `${number} ${status}`,
          ...leases.map(({ status: state, tenants }) => {
            const [name] = tenants.map(({ tenant }) => tenant.name.split(' ')[0]);
            return state === 'ACTIVE' ? name : `${name} ${state}`;
          }),
        ].join(', '),
      );
    const ledger = async (...leaseIds: string[]) => [
      await client.charge.findMany({
        where: { leaseId: { in: leaseIds } },
        orderBy: { id: 'asc' },
      }),
      await client.payment.findMany({
        where: { leaseId: { in: leaseIds } },
        orderBy: { id: 'asc' },
      }),
    ];
    const said = async (leaseId: string) =>
      (await notesOn(client, { leaseId })).map(({ actorName, message }) => {
        expect(actorName).toBe(BY);
        return message;
      });
    const move = (leaseId: string, unitId: string, over: MoveOptions = {}) =>
      changeHome(organizationId, leaseId, unitId, { client, now, actorName: BY, ...over });
    const choices = async (leaseId: string) => {
      const found = await homesToChoose(organizationId, leaseId, { client, now });
      return new Map(
        found?.buildings.flatMap(({ homes: all }) => all.map(({ id, ...home }) => [id, home])),
      );
    };
    const autopay = async (
      { tenantId, unitId }: Pick<Lease, 'tenantId' | 'unitId'>,
      data: Partial<Prisma.AutopayUncheckedCreateInput> = {},
    ) =>
      client.autopay.create({
        data: {
          ...{ organizationId, tenantId, unitId, paymentMethodId: await h.method(tenantId) },
          ...{ upTo: '1500.00', since: at('2026-12-02'), agreedAt: at('2026-12-02') },
          ...data,
        },
      });
    const { id: propertyId } = await client.property.findFirstOrThrow({
      where: { organizationId },
    });
    return {
      ...h,
      ...{ propertyId, vacant, year, monthly, post, posted, read, homes, ledger, said, move },
      ...{ choices, autopay, copy: copies(client, organizationId) },
    };
  }

  describe('to an empty one', () => {
    it('takes the lease after it along, and all that was paid and is due', () =>
      rolledBack(prisma, async (client) => {
        const h = await landlord(client);
        const lease = await h.year('Alex Rivera');
        const { unitId, tenantId } = lease;
        await h.year('Kim Lee', {
          ...{ unitId, startDate: d('2025-12-01'), endDate: d('2026-11-30') },
          ...{ status: 'ENDED', moveOutDate: d('2026-11-30') },
        });
        const next = await h.year('', {
          ...{ unitId, tenantId, startDate: d('2027-12-01'), endDate: d('2028-11-30') },
        });
        // Somebody whose lease is still being written stays with this home.
        const other = await h.year('Sam Reed', {
          ...{ unitId, startDate: d('2028-12-01'), endDate: d('2029-11-30'), status: 'DRAFT' },
        });
        const to = await h.vacant();
        await h.posted();
        await h.pay(lease.id, '1500.00', '2026-12-01');
        const before = await h.ledger(lease.id);
        expect(before.map((rows) => rows.length)).toEqual([4, 1]);
        await h.move(lease.id, to, { confirmed: false, signatures: 'ask' });
        expect(await h.homes()).toEqual([
          '101 VACANT, Kim ENDED, Sam DRAFT',
          '102 OCCUPIED, Alex, Alex',
        ]);
        const text = 'Moved from Maple Court 101 to Maple Court 102';
        expect(await h.said(lease.id)).toEqual([text]);
        expect(await h.said(next.id)).toEqual([text]);
        expect(await h.said(other.id)).toEqual([]);
        await h.post('2027-03-10');
        expect(await h.ledger(lease.id)).toEqual(before);
        // It can be asked for with any of the leases, and goes back the same way.
        await h.move(next.id, unitId, { confirmed: false, signatures: 'ask' });
        expect(await h.homes()).toEqual([
          '101 OCCUPIED, Kim ENDED, Alex, Alex, Sam DRAFT',
          '102 VACANT',
        ]);
        expect(await h.ledger(lease.id)).toEqual(before);
      }));

    it('takes along a renewal that was called off, but not the lease of somebody else', () =>
      rolledBack(prisma, async (client) => {
        const h = await landlord(client);
        const alex = await h.year('Alex Rivera');
        const { unitId, tenantId } = alex;
        const next = { unitId, startDate: d('2027-12-01'), endDate: d('2028-11-30') };
        const renews = { termsSnapshot: { renewsLeaseId: alex.id } };
        const off = await h.year('', {
          ...{ ...next, ...renews, tenantId },
          ...{ status: 'TERMINATED', moveOutDate: d('2027-03-01') },
        });
        // It was to renew that one as well, until only Kim was left on it.
        const kim = await h.year('Kim Lee', { ...next, ...renews });
        await h.move(alex.id, await h.vacant());
        expect(await h.homes()).toEqual([
          '101 OCCUPIED, Kim',
          '102 OCCUPIED, Alex, Alex TERMINATED',
        ]);
        expect(await h.said(off.id)).toHaveLength(1);
        expect(await h.said(kim.id)).toEqual([]);
        // There is nothing to put right about one that never was.
        expect(await homesToChoose(h.organizationId, off.id, { client, now })).toBeNull();
        await expect(h.move(off.id, unitId)).rejects.toThrow('This has changed. Reload the page.');
      }));

    it('takes one that is over', () =>
      rolledBack(prisma, async (client) => {
        const h = await landlord(client);
        const past = await h.year('Alex Rivera', {
          ...{ startDate: d('2025-12-01'), endDate: d('2026-11-30') },
          ...{ status: 'ENDED', moveOutDate: d('2026-11-30') },
        });
        await h.year('Kim Lee', { unitId: past.unitId });
        const to = await h.vacant();
        await h.move(past.id, to);
        // Nobody lives there because of that.
        expect(await h.homes()).toEqual(['101 OCCUPIED, Kim', '102 VACANT, Alex ENDED']);
      }));

    it('lets those who lived there before go on, once somebody has seen what they owe then', () =>
      rolledBack(prisma, async (client) => {
        const h = await landlord(client);
        const kim = await h.monthly('Kim Lee');
        const { unitId } = kim;
        const alex = await h.year('Alex Rivera', {
          ...{ unitId, startDate: d('2027-02-01'), endDate: d('2028-01-31') },
        });
        const to = await h.vacant();
        await h.posted();
        for (const month of ['2026-10-01', '2026-11-01', '2026-12-01', '2027-01-01'])
          await h.pay(kim.id, '1400.00', month);
        const months = ['2026-10-01', '2026-11-01', '2026-12-01', '2027-01-01'];
        expect(await h.rent(kim.id)).toEqual(months);
        const before = await h.ledger(kim.id, alex.id);
        const asked = await h.move(alex.id, to, { confirmed: false }).catch((error) => error);
        expect(asked).toBeInstanceOf(OwedElsewhere);
        expect(asked.owed).toEqual([{ name: 'Kim Lee', before: 0, after: 280_000 }]);
        expect(await h.homes()).toEqual(['101 OCCUPIED, Kim, Alex', '102 VACANT']);
        expect(await h.ledger(kim.id, alex.id)).toEqual(before);
        expect(await h.said(alex.id)).toEqual([]);

        await h.move(alex.id, to);
        expect(await h.homes()).toEqual(['101 OCCUPIED, Kim', '102 OCCUPIED, Alex']);
        expect(await h.rent(kim.id)).toEqual([...months, '2027-02-01', '2027-03-01']);
        expect(await h.rent(alex.id)).toEqual(['2027-02-01', '2027-03-01']);
        expect(await h.said(kim.id)).toEqual([
          'Alex Rivera’s lease moved from Maple Court 101 to Maple Court 102',
        ]);
        // From then on nobody takes the home from Kim without a word about it.
        expect((await h.choices(alex.id)).get(unitId)).toMatchObject({
          ...{ problem: null, swap: { leaseId: kim.id, people: ['Kim Lee'] } },
        });
        await expect(h.move(alex.id, unitId)).rejects.toThrow('This has changed. Reload the page.');
      }));

    it('charges them for every month since, also where nobody has paid yet', () =>
      rolledBack(prisma, async (client) => {
        const h = await landlord(client);
        const kim = await h.monthly('Kim Lee');
        const alex = await h.year('Alex Rivera', {
          ...{ unitId: kim.unitId, startDate: d('2027-01-01'), endDate: d('2027-12-31') },
        });
        await h.posted();
        const months = ['2026-10-01', '2026-11-01', '2026-12-01'];
        expect(await h.rent(kim.id)).toEqual(months);
        await h.move(alex.id, await h.vacant());
        const all = [...months, '2027-01-01', '2027-02-01', '2027-03-01'];
        expect(await h.rent(kim.id)).toEqual(all);
        // It is the same where theirs is the one that goes, and that is all it says.
        const dana = await h.monthly('Dana Das');
        await h.year('Sam Reed', {
          ...{ unitId: dana.unitId, startDate: d('2027-01-01'), endDate: d('2027-12-31') },
        });
        await h.posted();
        expect(await h.rent(dana.id)).toEqual(months);
        await h.move(dana.id, await h.vacant());
        expect(await h.rent(dana.id)).toEqual(all);
        expect(await h.said(dana.id)).toEqual(['Moved from Maple Court 103 to Maple Court 104']);
      }));

    it('says nothing about money where today stays the same', () =>
      rolledBack(prisma, async (client) => {
        const h = await landlord(client);
        const kim = await h.monthly('Kim Lee');
        const { unitId } = kim;
        // They have signed for April, so Kim's rent ends with March.
        const alex = await h.year('Alex Rivera', {
          ...{ unitId, startDate: d('2027-04-01'), endDate: d('2028-03-31') },
        });
        const to = await h.vacant();
        await h.posted();
        await h.post('2027-04-01');
        expect((await h.rent(kim.id)).at(-1)).toBe('2027-03-01');
        await h.move(alex.id, to, { confirmed: false });
        await h.post('2027-04-01');
        expect((await h.rent(kim.id)).at(-1)).toBe('2027-04-01');
        expect(await h.said(kim.id)).toHaveLength(1);
      }));
  });

  describe('where somebody has a lease', () => {
    it('follows a lease that goes on from month to month', () =>
      rolledBack(prisma, async (client) => {
        const h = await landlord(client);
        const kim = await h.monthly('Kim Lee');
        const april = { startDate: d('2027-04-01'), endDate: d('2028-03-31') };
        const alex = await h.year('Alex Rivera', april);
        await h.posted();
        await h.move(alex.id, kim.unitId, { confirmed: false });
        expect(await h.homes()).toEqual(['101 OCCUPIED, Kim, Alex', '102 VACANT']);
        await h.post('2027-04-01');
        expect((await h.rent(kim.id)).at(-1)).toBe('2027-03-01');
        expect(await h.rent(alex.id)).toEqual(['2027-04-01']);

        // Not once rent is paid for a day that would be theirs.
        const dana = await h.monthly('Dana Das');
        await h.posted();
        await h.post('2027-04-01');
        for (const month of ['10', '11', '12', '01', '02', '03', '04'])
          await h.pay(dana.id, '1400.00', `${Number(month) > 9 ? 2026 : 2027}-${month}-01`);
        await expect(h.move(alex.id, dana.unitId)).rejects.toMatchObject({
          ...{ message: 'Rent for Apr 2027 is paid on Dana Das’s lease.', field: 'home' },
        });
        expect((await h.rent(dana.id)).at(-1)).toBe('2027-04-01');
      }));

    it('follows the lease that it goes on with', () =>
      rolledBack(prisma, async (client) => {
        const h = await landlord(client);
        const first = await h.monthly('Alex Rivera');
        const { unitId, tenantId } = first;
        const next = await h.year('', { tenantId });
        await h.posted();
        for (const month of ['2026-10-01', '2026-11-01']) await h.pay(first.id, '1400.00', month);
        // Since December they were charged for both homes.
        await expect(h.move(next.id, unitId, { confirmed: false })).rejects.toMatchObject({
          owed: [{ name: 'Alex Rivera', before: 560_000, after: 0 }],
        });
        await h.move(next.id, unitId);
        expect(await h.homes()).toEqual(['101 OCCUPIED, Alex, Alex', '102 VACANT']);
        expect(await h.rent(first.id)).toEqual(['2026-10-01', '2026-11-01']);
        expect(await h.rent(next.id)).toHaveLength(4);
      }));

    it('shares no day with somebody else’s', () =>
      rolledBack(prisma, async (client) => {
        const h = await landlord(client);
        const alex = await h.year('Alex Rivera');
        // It begins on the last day of Alex's.
        const kim = await h.year('Kim Lee', {
          ...{ startDate: d('2027-11-30'), endDate: d('2028-11-29') },
        });
        const dana = await h.year('Dana Das', { endDate: d('2027-05-31') });
        await h.year('Sam Reed', {
          ...{ unitId: dana.unitId, startDate: d('2027-06-01'), endDate: d('2028-05-31') },
        });
        const offered = await h.choices(alex.id);
        expect(offered.get(kim.unitId)).toMatchObject({ problem: null, swap: { leaseId: kim.id } });
        // Two are in the way there, and only one of them could come here.
        expect(offered.get(dana.unitId)).toMatchObject({
          ...{ problem: 'Sam Reed has a lease here from Jun 1, 2027.', swap: null },
        });
        // One from month to month doesn't end because somebody lives there already.
        const lee = await h.monthly('Lee Low');
        expect((await h.choices(lee.id)).get(alex.unitId)).toMatchObject({
          ...{ problem: null, swap: { leaseId: alex.id } },
        });
      }));

    it('says who is in the way', () =>
      rolledBack(prisma, async (client) => {
        const h = await landlord(client);
        const alex = await h.year('Alex Rivera');
        const { unitId } = alex;
        // Before and after it, others live in the old home, so nobody could go there in exchange.
        await h.year('Pat Poe', {
          ...{ unitId, startDate: d('2026-01-01'), endDate: d('2026-11-30') },
          ...{ status: 'ENDED', moveOutDate: d('2026-11-30') },
        });
        await h.year('Sam Reed', {
          ...{ unitId, startDate: d('2027-12-01'), endDate: d('2028-11-30') },
        });
        const past = { status: 'ENDED' } as const;
        const left = await h.year('Kim Lee', {
          ...{ ...past, startDate: d('2026-06-01'), endDate: d('2026-12-31') },
        });
        const both = await h.year('Kim Lee', {
          ...{ ...past, startDate: d('2026-01-01'), endDate: d('2026-12-31') },
        });
        await h.year('Dana Das', {
          ...{ unitId: both.unitId, startDate: d('2027-01-01'), endDate: d('2027-12-31') },
        });
        const later = await h.year('Robin Hale', {
          ...{ startDate: d('2027-06-01'), endDate: d('2028-05-31') },
        });
        const before = await h.homes();
        const offered = await h.choices(alex.id);
        for (const [home, message] of [
          [left.unitId, 'Kim Lee lived here from Jun 1, 2026 to Dec 31, 2026.'],
          [both.unitId, 'Dana Das has a lease here since Jan 1, 2027.'],
          [later.unitId, 'Robin Hale has a lease here from Jun 1, 2027.'],
        ]) {
          await expect(h.move(alex.id, home)).rejects.toMatchObject({ message, field: 'home' });
          expect(offered.get(home)).toMatchObject({ problem: message, swap: null });
        }
        expect(await h.homes()).toEqual(before);
      }));

    it('begins on the day the one before it moved out', () =>
      rolledBack(prisma, async (client) => {
        const h = await landlord(client);
        const alex = await h.year('Alex Rivera');
        const kim = await h.year('Kim Lee', {
          ...{ startDate: d('2026-01-01'), endDate: d('2026-12-31') },
          ...{ status: 'ENDED', moveOutDate: d('2026-12-01'), term: 'FIXED_THEN_MONTHLY' },
        });
        await h.move(alex.id, kim.unitId);
        expect(await h.homes()).toEqual(['101 VACANT', '102 OCCUPIED, Kim ENDED, Alex']);
      }));

    it('trades places with the one who was entered for this home', () =>
      rolledBack(prisma, async (client) => {
        const h = await landlord(client);
        const alex = await h.year('Alex Rivera');
        const kim = await h.year('Kim Lee');
        const next = await h.year('', {
          ...{ unitId: kim.unitId, tenantId: kim.tenantId },
          ...{ startDate: d('2027-12-01'), endDate: d('2028-11-30') },
        });
        await h.posted();
        const before = await h.ledger(alex.id, kim.id);
        expect((await h.choices(alex.id)).get(kim.unitId)).toEqual({
          ...{ name: 'Maple Court 102', who: 'Kim Lee', problem: null },
          ...{ swap: { leaseId: kim.id, people: ['Kim Lee'] } },
          ...{ signed: false, sent: false, rentCents: null },
        });
        const stale = { message: 'This has changed. Reload the page.', field: undefined };
        // Only as whoever saves it was told.
        for (const swap of [null, alex.id, 'nobody'])
          await expect(h.move(alex.id, kim.unitId, { swap })).rejects.toMatchObject(stale);
        await h.move(alex.id, kim.unitId, { swap: next.id, confirmed: false });
        expect(await h.homes()).toEqual(['101 OCCUPIED, Kim, Kim', '102 OCCUPIED, Alex']);
        const there = 'Moved from Maple Court 101 to Maple Court 102';
        const here = 'Moved from Maple Court 102 to Maple Court 101';
        expect(await h.said(alex.id)).toEqual([there]);
        for (const { id } of [kim, next]) expect(await h.said(id)).toEqual([here]);
        await h.post('2027-03-10');
        expect(await h.ledger(alex.id, kim.id)).toEqual(before);
        // Nobody comes back from a home that is empty.
        const to = await h.vacant();
        await expect(h.move(alex.id, to, { swap: kim.id })).rejects.toMatchObject(stale);
      }));

    it('says who lives in each home, building by building', () =>
      rolledBack(prisma, async (client) => {
        const h = await landlord(client);
        const { organizationId } = h;
        const alex = await h.year('Alex Rivera');
        const { unitId: shared, id: leaseId } = await h.year('Kim Lee');
        const tenantId = await h.tenant('Dana Das');
        await client.leaseTenant.create({ data: { organizationId, leaseId, tenantId } });
        const later = await h.year('Sam Ode', {
          ...{ startDate: d('2027-04-01'), endDate: d('2028-03-31') },
        });
        const far = await h.year('Pat Poe', {
          ...{ startDate: d('2028-05-01'), endDate: d('2029-04-30') },
        });
        const empty = await h.vacant();
        // Of those who come one after the other it is who lives there now.
        await h.year('Lee Low', {
          unitId: shared,
          ...{ startDate: d('2027-12-01'), endDate: d('2028-11-30') },
        });
        const { units } = await client.property.create({
          data: {
            ...{ organizationId, name: 'Birch House', type: 'SINGLE_UNIT' },
            ...{ street: '3 Birch St', city: 'Austin', state: 'TX', postalCode: '78701' },
            units: { create: { number: '1', isImplicit: true } },
          },
          include: { units: true },
        });
        const found = await homesToChoose(organizationId, alex.id, { client, now });
        expect(
          found!.buildings.map(({ name, homes }) => [
            name,
            homes.map((one) => [one.name, one.who]),
          ]),
        ).toEqual([
          ['Birch House', [['Birch House', 'Vacant']]],
          [
            'Maple Court',
            [
              ['Maple Court 102', 'Kim Lee and Dana Das'],
              ['Maple Court 103', 'Sam Ode from Apr 1'],
              ['Maple Court 104', 'Pat Poe from May 1, 2028'],
              ['Maple Court 105', 'Vacant'],
            ],
          ],
        ]);
        expect(found).toMatchObject({ from: 'Maple Court 101', rent: null });
        expect(found!.buildings.flatMap(({ homes }) => homes.map(({ id }) => id))).toEqual([
          ...[units[0].id, shared, later.unitId, far.unitId, empty],
        ]);
      }));

    it('sends nobody to a home that is archived', () =>
      rolledBack(prisma, async (client) => {
        const h = await landlord(client);
        const past = await h.year('Alex Rivera', {
          ...{ status: 'ENDED', moveOutDate: d('2027-01-31') },
        });
        const kim = await h.year('Kim Lee');
        const swap = { leaseId: kim.id, people: ['Kim Lee'] };
        expect((await h.choices(past.id)).get(kim.unitId)).toMatchObject({ swap });
        const archived = { status: 'ARCHIVED' } as const;
        await client.unit.update({ where: { id: past.unitId }, data: archived });
        expect((await h.choices(past.id)).get(kim.unitId)).toMatchObject({
          ...{ swap: null, problem: 'Kim Lee has a lease here since Dec 1, 2026.' },
        });
        await expect(h.move(kim.id, past.unitId, { swap: past.id })).rejects.toMatchObject({
          ...{ message: 'This home is archived. Restore it first.', field: 'home' },
        });
        // From there to an open one it can go.
        await h.move(past.id, await h.vacant());
        expect(await h.homes()).toEqual([
          ...['101 ARCHIVED', '102 OCCUPIED, Kim', '103 VACANT, Alex ENDED'],
        ]);
        await client.property.update({
          where: { id: h.propertyId },
          data: { archivedAt: now },
        });
        await expect(h.move(past.id, past.unitId)).rejects.toMatchObject({ field: 'home' });
        expect(await h.choices(past.id)).toEqual(new Map());
      }));
  });

  it('is only for a home and a lease of this landlord', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlord(client);
      const other = await landlord(client);
      const alex = await h.year('Alex Rivera');
      const theirs = await other.year('Kim Lee');
      const to = await other.vacant();
      for (const home of [to, 'nowhere'])
        await expect(h.move(alex.id, home)).rejects.toMatchObject({
          ...{ message: 'Choose a home.', field: 'home' },
        });
      const stale = 'This has changed. Reload the page.';
      await expect(h.move(alex.id, alex.unitId)).rejects.toThrow(stale);
      await expect(h.move(theirs.id, alex.unitId)).rejects.toThrow(stale);
      expect(await homesToChoose(h.organizationId, theirs.id, { client, now })).toBeNull();
      expect([...(await h.choices(alex.id)).keys()]).toEqual([]);
      expect(await h.homes()).toEqual(['101 OCCUPIED, Alex']);
      expect(await other.homes()).toEqual(['101 OCCUPIED, Kim', '102 VACANT']);
    }));

  describe('signatures', () => {
    it('are kept or asked for again, as somebody says', () =>
      rolledBack(prisma, async (client) => {
        const h = await landlord(client);
        const [alex, kim] = [await h.year('Alex Rivera'), await h.year('Kim Lee')];
        const swap = { swap: kim.id };
        const copyOf = ({ id, tenantId }: Lease) => h.copy(id, [tenantId]);
        const [stands, theirs] = [await copyOf(alex), await copyOf(kim)];
        const offered = async (unitId: string) => (await h.choices(alex.id)).get(unitId);
        expect(await offered(kim.unitId)).toMatchObject({ signed: true, sent: false });
        await expect(
          h.move(alex.id, kim.unitId, { ...swap, signatures: 'ask' }),
        ).rejects.toMatchObject({ message: 'Choose one.', field: 'signatures' });
        expect(await h.homes()).toEqual(['101 OCCUPIED, Alex', '102 OCCUPIED, Kim']);
        await h.move(alex.id, kim.unitId, { ...swap, signatures: 'keep' });
        const there = 'Moved from Maple Court 101 to Maple Court 102';
        const here = 'Moved from Maple Court 102 to Maple Court 101';
        expect(await h.said(alex.id)).toEqual([`${there} · Signatures kept`]);
        expect(await h.said(kim.id)).toEqual([`${here} · Signatures kept`]);
        // Their copies name the home they came from, so nothing is asked on the way back.
        expect(await offered(alex.unitId)).toMatchObject({ signed: false, sent: false });
        await h.move(alex.id, alex.unitId, { ...swap, signatures: 'ask' });
        expect((await h.said(alex.id)).at(-1)).toBe(here);
        for (const state of [stands, theirs]) expect(await state()).toEqual(['SIGNED', 'stands']);

        await h.move(alex.id, kim.unitId, { ...swap, signatures: 'again' });
        for (const state of [stands, theirs])
          expect(await state()).toEqual(['NOT_SENT', 'superseded']);
        expect((await h.said(alex.id)).at(-1)).toBe(`${there} · To be signed again`);
      }));

    it('stay without a question where nothing was signed here, or it is over', () =>
      rolledBack(prisma, async (client) => {
        const h = await landlord(client);
        for (const eSignStatus of ['SIGNED', 'SIGNED_ELSEWHERE'] as const) {
          const [unitId, to] = [await h.vacant(), await h.vacant()];
          const first = await h.year('Alex Rivera', {
            ...{ unitId, startDate: d('2025-12-01'), endDate: d('2026-11-30') },
          });
          const { tenantId } = first;
          const stands = await h.copy(first.id, [tenantId]);
          const { id } = await h.year('', { unitId, tenantId, eSignStatus });
          expect((await h.choices(id)).get(to)).toMatchObject({ signed: false, sent: false });
          await h.move(id, to, { signatures: 'ask' });
          expect(await h.read(id)).toMatchObject({ unitId: to, eSignStatus });
          expect((await h.said(id)).join()).toMatch(
            /^Moved from Maple Court \d+ to Maple Court \d+$/,
          );
          // Everyone has signed the one before it, which was over by then.
          expect(await h.read(first.id)).toMatchObject({ unitId: to });
          expect(await stands()).toEqual(['SIGNED', 'stands']);
        }
        const past = await h.year('Kim Lee', { status: 'ENDED', moveOutDate: d('2027-01-31') });
        const stands = await h.copy(past.id, [past.tenantId]);
        const to = await h.vacant();
        expect((await h.choices(past.id)).get(to)).toMatchObject({ signed: false, sent: false });
        await h.move(past.id, to, { signatures: 'ask' });
        expect(await h.read(past.id)).toMatchObject({ unitId: to });
        expect(await stands()).toEqual(['SIGNED', 'stands']);
      }));

    it('are waited for no longer where a copy is out', () =>
      rolledBack(prisma, async (client) => {
        const h = await landlord(client);
        // Nobody has signed yet, or only some of them.
        for (const eSignStatus of ['SENT', 'PARTIALLY_SIGNED'] as const) {
          const { id, tenantId } = await h.year('Alex Rivera');
          const stands = await h.copy(id, [tenantId], false);
          await client.lease.update({ where: { id }, data: { eSignStatus } });
          const to = await h.vacant();
          expect((await h.choices(id)).get(to)).toMatchObject({ signed: false, sent: true });
          await h.move(id, to, { signatures: 'ask' });
          expect(await stands()).toEqual(['NOT_SENT', 'superseded']);
        }
      }));
  });

  describe('autopay', () => {
    it('goes along, and takes no month twice', () =>
      rolledBack(prisma, async (client) => {
        const h = await landlord(client);
        const alex = await h.year('Alex Rivera');
        const to = await h.vacant();
        await h.posted();
        await h.pay(alex.id, '4500.00', '2027-02-01');
        const { id } = await h.autopay(alex, { since: d('2027-03-01'), daysBefore: 1 });
        const take = (day: Date) =>
          takeAutopay(h.organizationId, { client, now: day, provider: new MockPaymentsProvider() });
        const taken = async () =>
          (await client.payment.findMany({ where: { leaseId: alex.id } })).length;
        await take(at('2027-03-01'));
        expect(await taken()).toBe(2);
        await h.move(alex.id, to);
        expect(await client.autopay.findMany({ where: { tenantId: alex.tenantId } })).toEqual([
          expect.objectContaining({ id, unitId: to, stoppedAt: null, daysBefore: 1 }),
        ]);
        await take(at('2027-03-02'));
        expect(await taken()).toBe(2);
        await take(at('2027-04-01'));
        expect(await taken()).toBe(3);
      }));

    it('trades places with one from an earlier stay', () =>
      rolledBack(prisma, async (client) => {
        const h = await landlord(client);
        const alex = await h.year('Alex Rivera');
        const { tenantId } = alex;
        const earlier = await h.year('', {
          ...{ tenantId, startDate: d('2025-01-01'), endDate: d('2025-12-31') },
          ...{ status: 'ENDED', moveOutDate: d('2025-12-31') },
        });
        const [live, old] = [
          await h.autopay(alex, { daysBefore: 2 }),
          await h.autopay(earlier, {
            ...{ stoppedAt: at('2025-12-31'), stoppedByOffice: true, share: '700.00' },
          }),
        ];
        const run = (autopay: typeof live, leaseId: string, day: string) =>
          client.autopayRun.create({
            data: {
              ...{ organizationId: h.organizationId, autopayId: autopay.id, leaseId },
              ...{ dueDate: d(day), paymentMethodId: autopay.paymentMethodId },
              ...{ amount: '1500.00', status: 'DONE' },
            },
          });
        await run(live, alex.id, '2027-02-01');
        await run(old, earlier.id, '2025-12-01');
        // Both have tried this one.
        await run(live, alex.id, '2027-01-01');
        await run(old, alex.id, '2027-01-01');
        const state = async () =>
          (
            await client.autopay.findMany({
              where: { tenantId },
              include: { runs: { orderBy: { dueDate: 'asc' } } },
            })
          )
            .map(({ unitId, paymentMethodId, daysBefore, share, runs, ...one }) => ({
              ...{ unitId, paymentMethodId, daysBefore, share: share?.toString() },
              ...{ stoppedAt: one.stoppedAt, stoppedByOffice: one.stoppedByOffice },
              runs: runs.map(({ dueDate }) => dueDate.toISOString().slice(0, 10)),
            }))
            .sort((a, b) => a.daysBefore - b.daysBefore);
        const theirs = {
          ...{ paymentMethodId: old.paymentMethodId, daysBefore: 0, share: '700' },
          ...{ stoppedAt: at('2025-12-31'), stoppedByOffice: true },
          runs: ['2025-12-01', '2027-01-01'],
        };
        const running = {
          ...{ paymentMethodId: live.paymentMethodId, daysBefore: 2, share: undefined },
          ...{ stoppedAt: null, stoppedByOffice: false, runs: ['2027-01-01', '2027-02-01'] },
        };
        expect(await state()).toEqual([
          { unitId: earlier.unitId, ...theirs },
          { unitId: alex.unitId, ...running },
        ]);
        await h.move(alex.id, earlier.unitId);
        expect(await h.homes()).toEqual(['101 VACANT', '102 OCCUPIED, Alex ENDED, Alex']);
        expect(await state()).toEqual([
          { unitId: alex.unitId, ...theirs },
          { unitId: earlier.unitId, ...running },
        ]);
        // One that is off takes nobody's place.
        await client.autopay.updateMany({
          where: { tenantId, stoppedAt: null },
          data: { stoppedAt: now },
        });
        const off = await state();
        await h.move(alex.id, alex.unitId);
        expect(await state()).toEqual(off);
      }));

    it('stays with those who still live there', () =>
      rolledBack(prisma, async (client) => {
        const h = await landlord(client);
        const kim = await h.monthly('Kim Lee', { status: 'ENDED', moveOutDate: d('2026-11-15') });
        const { unitId } = kim;
        // Alex has come back to a home that was somebody else's for a while.
        const alex = await h.year('Alex Rivera', { unitId });
        const earlier = await h.year('', {
          ...{ unitId, tenantId: alex.tenantId },
          ...{ startDate: d('2025-10-01'), endDate: d('2026-09-15') },
          ...{ status: 'ENDED', moveOutDate: d('2026-09-15') },
        });
        const { id } = await h.autopay(alex);
        const other = await h.autopay(kim, { stoppedAt: at('2026-11-15') });
        const homeOf = async (one: string) =>
          (await client.autopay.findUniqueOrThrow({ where: { id: one } })).unitId;
        const to = await h.vacant();
        await h.move(earlier.id, to);
        expect(await h.homes()).toEqual([
          '101 OCCUPIED, Kim ENDED, Alex',
          '102 VACANT, Alex ENDED',
        ]);
        expect(await homeOf(id)).toBe(unitId);
        await h.move(alex.id, to);
        expect(await homeOf(id)).toBe(to);
        expect(await homeOf(other.id)).toBe(unitId);
      }));

    it('trades places with the tenants', () =>
      rolledBack(prisma, async (client) => {
        const h = await landlord(client);
        const [alex, kim] = [await h.year('Alex Rivera'), await h.year('Kim Lee')];
        const [one, other] = [await h.autopay(alex), await h.autopay(kim)];
        await h.move(alex.id, kim.unitId, { swap: kim.id });
        const homes = async () =>
          new Map(
            (await client.autopay.findMany({ where: { organizationId: h.organizationId } })).map(
              ({ id, unitId }) => [id, unitId],
            ),
          );
        expect(await homes()).toEqual(
          new Map([
            [one.id, kim.unitId],
            [other.id, alex.unitId],
          ]),
        );
      }));
  });

  it('takes along what they reported while they lived there', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlord(client);
      const { organizationId, propertyId } = h;
      const alex = await h.year('Alex Rivera');
      const { unitId, tenantId } = alex;
      const kim = await h.year('Kim Lee', {
        ...{ unitId, startDate: d('2025-12-01'), endDate: d('2026-11-30') },
        ...{ status: 'ENDED', moveOutDate: d('2026-11-30') },
      });
      const oak = await client.property.create({
        data: {
          ...{ organizationId, name: 'Oak Row', type: 'MULTI_UNIT', street: '2 Oak St' },
          ...{ city: 'Austin', state: 'TX', postalCode: '78702' },
          units: { create: { number: '7', status: 'VACANT' } },
        },
        include: { units: true },
      });
      const [{ id: to }] = oak.units;
      const report = async (title: string, day: string, by: string | null, target: object) => {
        const { id } = await client.maintenanceRequest.create({
          data: {
            ...{ organizationId, propertyId, unitId, title },
            ...{ tenantId: by, createdAt: at(day) },
          },
        });
        const key = `${organizationId}/${title}`;
        const { id: documentId } = await client.document.create({
          data: {
            ...{ organizationId, name: `${title}.jpg`, kind: 'PHOTO', storageKey: key },
            ...{ sizeBytes: 1, mimeType: 'image/jpeg', ...target },
          },
        });
        await client.maintenancePhoto.create({
          data: {
            ...{ organizationId, maintenanceRequestId: id, documentId, storageKey: key },
            ...{ sizeBytes: 1, mimeType: 'image/jpeg' },
          },
        });
      };
      // The office's own photos hang on the home, those of tenants on their lease.
      await report('Sink', '2027-01-15', tenantId, { unitId });
      await report('Door', '2027-02-15', tenantId, { leaseId: alex.id });
      await report('Roof', '2027-01-20', null, { unitId });
      await report('Lamp', '2026-05-01', kim.tenantId, { unitId });
      await report('Old', '2026-05-01', tenantId, { unitId });
      const where = async () =>
        (
          await client.maintenanceRequest.findMany({
            where: { organizationId },
            orderBy: { title: 'asc' },
            include: { photos: { include: { document: true } }, unit: true, property: true },
          })
        ).map(({ title, unit, property, photos: [{ document }] }) =>
          [
            ...[title, property.name, unit!.number],
            document!.leaseId
              ? 'on the lease'
              : document!.unitId === unit!.id
                ? 'here'
                : 'elsewhere',
          ].join(' '),
        );
      await h.move(alex.id, to);
      expect(await where()).toEqual([
        'Door Oak Row 7 on the lease',
        'Lamp Maple Court 101 here',
        'Old Maple Court 101 here',
        'Roof Maple Court 101 here',
        'Sink Oak Row 7 here',
      ]);
      expect(await h.said(alex.id)).toEqual(['Moved from Maple Court 101 to Oak Row 7']);
      // Somebody else lives there after them, and Kim's lease goes now.
      const sam = await h.year('Sam Reed', { unitId });
      await report('Bell', '2027-01-20', kim.tenantId, { unitId });
      await h.move(kim.id, to);
      expect((await where()).slice(0, 3)).toEqual([
        'Bell Maple Court 101 here',
        'Door Oak Row 7 on the lease',
        'Lamp Oak Row 7 here',
      ]);
      expect(await h.said(sam.id)).toEqual([]);
    }));

  it('takes along what they reported about all of the building', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlord(client);
      const { organizationId, propertyId } = h;
      const { id, tenantId } = await h.year('Alex Rivera');
      const report = async (title: string, by: string | null) => {
        const about = { organizationId, storageKey: `${organizationId}/${title}`, sizeBytes: 1 };
        const { id: maintenanceRequestId } = await client.maintenanceRequest.create({
          data: { organizationId, propertyId, title, tenantId: by, createdAt: at('2027-01-15') },
        });
        const { id: documentId } = await client.document.create({
          data: {
            ...{ ...about, propertyId, name: `${title}.jpg`, kind: 'PHOTO' },
            mimeType: 'image/jpeg',
          },
        });
        await client.maintenancePhoto.create({
          data: { ...about, maintenanceRequestId, documentId, mimeType: 'image/jpeg' },
        });
      };
      await report('Boiler', null);
      await report('Hall', await h.tenant('Kim Lee'));
      await report('Roof', tenantId);
      const where = async () =>
        (
          await client.maintenanceRequest.findMany({
            where: { organizationId },
            orderBy: { title: 'asc' },
            include: { photos: { include: { document: true } }, unit: true, property: true },
          })
        ).map(({ title, unit, property, photos: [{ document }] }) => {
          // The photo is of the same place.
          expect([document!.unitId, document!.propertyId]).toEqual(
            unit ? [unit.id, null] : [null, property.id],
          );
          return [title, property.name, ...(unit ? [unit.number] : [])].join(' · ');
        });
      const home = async (name: string, type: 'MULTI_UNIT' | 'SINGLE_UNIT', number: string) => {
        const { units } = await client.property.create({
          data: {
            ...{ organizationId, name, type, street: '2 Oak St', city: 'Austin' },
            ...{ state: 'TX', postalCode: '78702' },
            units: {
              create: { number, isImplicit: type === 'SINGLE_UNIT', status: 'VACANT' },
            },
          },
          include: { units: true },
        });
        return units[0].id;
      };
      const stay = ['Boiler · Maple Court', 'Hall · Maple Court'];
      // Next door is the same building.
      await h.move(id, await h.vacant());
      expect(await where()).toEqual([...stay, 'Roof · Maple Court']);
      await h.move(id, await home('Oak Row', 'MULTI_UNIT', '7'));
      expect(await where()).toEqual([...stay, 'Roof · Oak Row']);
      await h.move(id, await home('18 Elm Street', 'SINGLE_UNIT', 'Whole property'));
      expect(await where()).toEqual([...stay, 'Roof · 18 Elm Street · Whole property']);
    }));

  it('waits until the letter about the deposit is taken back', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlord(client);
      const { organizationId } = h;
      const alex = await h.year('Alex Rivera', {
        ...{ status: 'ENDED', moveOutDate: d('2027-01-31') },
      });
      const kim = await h.year('Kim Lee');
      const { id } = await client.depositReturn.create({
        data: {
          ...{ organizationId, leaseId: alex.id, sentAt: now, sentBy: BY },
          ...{ statement: {}, settledOn: d('2027-02-10') },
        },
      });
      const message = 'Alex Rivera’s deposit statement was sent. Reopen it first.';
      await expect(h.move(alex.id, await h.vacant())).rejects.toThrow(message);
      await expect(h.move(kim.id, alex.unitId, { swap: alex.id })).rejects.toThrow(message);
      await client.depositReturn.update({
        where: { id },
        data: { sentAt: null, sentBy: null, statement: Prisma.DbNull, settledOn: null },
      });
      await h.move(kim.id, alex.unitId, { swap: alex.id });
      expect((await h.homes()).slice(0, 2)).toEqual([
        '101 OCCUPIED, Kim',
        '102 VACANT, Alex ENDED',
      ]);
    }));

  it('brings back only what is in the same home when an end is undone', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlord(client);
      const kim = await h.monthly('Kim Lee');
      const { unitId } = kim;
      const alex = await h.year('Alex Rivera', { unitId });
      const lease = await client.lease.findUniqueOrThrow({
        where: { id: alex.id },
        include: { unit: { select: { leases: true } } },
      });
      await client.$transaction((tx) =>
        closeLease(tx, h.organizationId, lease as never, 'ENDED', now, d('2027-02-28'), BY),
      );
      expect(await h.homes()).toEqual(['101 VACANT, Kim ENDED, Alex ENDED']);
      const to = await h.vacant();
      await h.move(kim.id, to);
      await reopenEnded(h.organizationId, alex.id, BY, { client, now });
      expect(await h.homes()).toEqual(['101 OCCUPIED, Alex', '102 VACANT, Kim ENDED']);
    }));
});
