import { randomUUID } from 'node:crypto';
import type { PrismaClient, ReminderAttemptStatus } from '@prisma/client';
import { afterAll, describe, expect, it } from 'vitest';
import { connect } from '@/lib/db/connect';
import { allHomes } from '@/lib/homes/look';
import { loadHomes } from '@/lib/homes/load';
import type { Site } from '@/lib/homes/types';
import { manager } from '../support/team';
import { createLandlord, d } from './landlord';
import { rolledBack } from './rolled-back';

/** What a manager sees of every home, on a day in December. */
const now = new Date('2026-12-24T15:00:00.000Z');

describe.skipIf(process.env.RUN_DB_INTEGRATION !== '1')('homes (PostgreSQL)', () => {
  const prisma = connect();
  afterAll(() => prisma.$disconnect());

  const from = (startDate: string, endDate: string, over: object = {}) =>
    ({ startDate: d(startDate), endDate: d(endDate), term: 'FIXED', ...over }) as const;

  /** A landlord on that day, and one of their homes as it is loaded then. */
  const test = (
    run: (
      at: Awaited<ReturnType<typeof createLandlord>> & {
        client: PrismaClient;
        see: (unitId: string, day?: Date) => Promise<ReturnType<typeof allHomes>[number]>;
      },
    ) => Promise<void>,
  ) =>
    rolledBack(prisma, async (client) => {
      const landlord = await createLandlord(client, now);
      const see = async (unitId: string, day = now) =>
        allHomes(await loadHomes(manager(landlord.organizationId), day, { client })).find(
          ({ id }) => id === unitId,
        )!;
      await run({ ...landlord, client, see });
    });

  it('counts nobody late until the day by which a manager lets them pay', () =>
    test(async ({ lease, post, see, organizationId, client }) => {
      const { unitId } = await lease(from('2026-12-01', '2027-11-30'));
      await post();
      await client.charge.updateMany({
        where: { organizationId },
        data: { payBy: d('2026-12-15') },
      });
      const lateSince = async (day: string) => {
        const { state, lateSince } = await see(unitId, d(day));
        return [state, lateSince];
      };
      expect(await lateSince('2026-12-15')).toEqual(['due', null]);
      expect(await lateSince('2026-12-16')).toEqual(['late', '2026-12-15']);
    }));

  it('shows this month’s rent as paid, on its way, due or late', () =>
    test(async ({ lease, pay, see, organizationId, client }) => {
      const { id, unitId } = await lease(from('2026-12-01', '2027-11-30'));
      // Its rent is posted by looking.
      expect(await see(unitId, d('2026-12-03'))).toMatchObject({
        state: 'due',
        openCents: 185_000,
        dueCents: 185_000,
        gotCents: 0,
      });
      // Five days of grace, and it is late.
      expect(await see(unitId, d('2026-12-06'))).toMatchObject({ state: 'due', lateSince: null });
      expect(await see(unitId)).toMatchObject({
        state: 'late',
        openCents: 185_000,
        lateSince: '2026-12-01',
        owesCents: 185_000,
        people: [{ name: 'Alex Rivera', phone: null, email: null }],
        lease: { id, from: '2026-12-01', to: '2027-11-30', next: null },
      });

      await pay(id, '850.00', '2026-12-05');
      expect(await see(unitId)).toMatchObject({
        state: 'late',
        openCents: 100_000,
        gotCents: 85_000,
      });
      await pay(id, '1000.00', '2026-12-20', 'PENDING');
      expect(await see(unitId)).toMatchObject({
        state: 'way',
        openCents: 100_000,
        owesCents: 0,
        gotCents: 85_000,
      });
      await client.payment.updateMany({ where: { organizationId }, data: { status: 'SUCCEEDED' } });
      expect(await see(unitId)).toMatchObject({
        state: 'paid',
        openCents: 0,
        lateSince: null,
        gotCents: 185_000,
      });
      // A month later there is new rent.
      expect(await see(unitId, d('2027-01-02'))).toMatchObject({
        state: 'due',
        openCents: 185_000,
        gotCents: 0,
      });
    }));

  it('keeps what else is owed apart from the rent', () =>
    test(async ({ lease, pay, see, organizationId, client }) => {
      const { id, unitId } = await lease(from('2026-12-01', '2027-11-30'));
      await see(unitId);
      await pay(id, '1850.00', '2026-12-01');
      const fee = { organizationId, leaseId: id, dueDate: d('2026-12-10') };
      await client.charge.create({
        data: { ...fee, kind: 'OTHER', amount: '40.00', description: 'Lost key' },
      });
      // A lost key makes nobody late with their rent.
      expect(await see(unitId)).toMatchObject({ state: 'due', openCents: 4_000, owesCents: 4_000 });
    }));

  it('knows since when the rent is late', () =>
    test(async ({ lease, pay, see, organizationId, client }) => {
      const { id, unitId } = await lease(from('2026-10-01', '2027-09-30'));
      await pay(id, '100.00', '2026-10-02');
      expect(await see(unitId)).toMatchObject({ state: 'late', lateSince: '2026-10-01' });
      await client.charge.create({
        data: {
          organizationId,
          leaseId: id,
          kind: 'DEPOSIT',
          amount: '500.00',
          dueDate: d('2026-10-01'),
          description: 'Deposit',
        },
      });
      // It goes to what is due first: the deposit, October, and part of November.
      await pay(id, '3000.00', '2026-11-20');
      expect(await see(unitId)).toMatchObject({ state: 'late', lateSince: '2026-11-01' });
    }));

  it('remembers how the last twelve months went', () =>
    test(async ({ lease, pay, see }) => {
      const { id, unitId } = await lease(from('2026-09-01', '2027-08-31'));
      await see(unitId);
      await pay(id, '1850.00', '2026-09-02');
      await pay(id, '1850.00', '2026-10-19');
      await pay(id, '1850.00', '2026-11-03');
      const { year } = await see(unitId);
      expect(year).toHaveLength(12);
      expect(year.slice(0, 8)).toEqual(Array(8).fill('none'));
      expect(year.slice(8)).toEqual(['paid', 'slow', 'paid', 'late']);
    }));

  it('follows tenants from one lease to the next, but not those who lived there before', () =>
    test(async ({ lease, pay, see, client }) => {
      const paying = async (lived: ReturnType<typeof from> & object, months: string[]) => {
        const one = await lease(lived);
        for (const month of months) await pay(one.id, '1850.00', `2026-${month}-01`);
        return one;
      };
      const moveOut = async ({ id, unitId }: { id: string; unitId: string }, on: string) => {
        await see(unitId, d(on));
        await client.lease.update({ where: { id }, data: { status: 'ENDED' } });
      };
      const before = await paying(from('2025-10-01', '2026-06-30'), ['05', '06']);
      await moveOut(before, '2026-06-30');
      const { unitId } = before;
      const first = await paying({ ...from('2026-07-01', '2026-10-31'), ...{ unitId } }, [
        '07',
        '08',
        '09',
        '10',
      ]);
      await moveOut(first, '2026-10-31');
      const { id } = await paying(
        { ...from('2026-11-01', '2027-10-31'), ...{ unitId, tenantId: first.tenantId } },
        ['11', '12'],
      );
      const seen = await see(unitId);
      expect(seen).toMatchObject({ state: 'paid', lease: { id, to: '2027-10-31' } });
      expect(seen.year.slice(0, 6)).toEqual(Array(6).fill('none'));
      expect(seen.year.slice(6)).toEqual(Array(6).fill('paid'));
    }));

  it('knows what follows a lease: a renewal, somebody else, or month after month', () =>
    test(async ({ lease, tenant, see }) => {
      const renewed = await lease(from('2026-01-01', '2026-12-31'));
      const { unitId, tenantId } = renewed;
      expect((await see(unitId)).lease).toMatchObject({ to: '2026-12-31', next: null });
      const next = await lease({ unitId, tenantId, ...from('2027-01-01', '2027-12-31') });
      expect((await see(unitId)).lease).toEqual({
        id: renewed.id,
        from: '2026-01-01',
        to: '2026-12-31',
        monthly: null,
        leaves: null,
        next: {
          id: next.id,
          from: '2027-01-01',
          to: '2027-12-31',
          same: true,
          who: 'Alex Rivera',
        },
        offer: null,
      });

      const leaving = await lease(
        from('2026-01-01', '2026-12-31', { moveOutDate: d('2026-12-28') }),
      );
      await lease({
        unitId: leaving.unitId,
        tenantId: await tenant('Mia Chen'),
        ...from('2027-01-15', '2027-12-31'),
      });
      expect((await see(leaving.unitId)).lease).toMatchObject({
        leaves: '2026-12-28',
        next: { from: '2027-01-15', same: false, who: 'Mia Chen' },
      });

      // One that was over in August and goes on.
      const monthly = await lease();
      expect((await see(monthly.unitId)).lease).toMatchObject({
        to: null,
        monthly: '2026-09-01',
        next: null,
      });
    }));

  it('is vacant until the day a lease starts', () =>
    test(async ({ home, lease, see, organizationId, client }) => {
      const unitId = await home();
      await client.unit.update({ where: { id: unitId }, data: { listedRent: '1775.00' } });
      expect(await see(unitId)).toMatchObject({
        state: 'vacant',
        rentCents: 177_500,
        people: [],
        lease: null,
        starts: null,
        draft: null,
        applicants: 0,
        applied: null,
        chosen: null,
        leftOver: null,
        year: [],
        autopay: [],
      });
      const applied = { organizationId, unitId };
      for (const [status, appliedAt] of [
        ['SUBMITTED', d('2026-12-20')],
        ['REVIEW', d('2026-12-18')],
        ['DECLINED', d('2026-12-22')],
      ] as const)
        await client.application.create({
          data: {
            ...applied,
            status,
            appliedAt,
            applicantName: 'Kim Lee',
            applicantEmail: 'kim@example.test',
          },
        });
      expect(await see(unitId)).toMatchObject({
        applicants: 2,
        applied: '2026-12-20',
        chosen: null,
        leftOver: null,
      });
      for (const [applicantName, decidedAt] of [
        ['Mia Chen', d('2026-12-21')],
        ['Ben Chen', d('2026-12-22')],
      ] as const)
        await client.application.create({
          data: {
            ...applied,
            ...{ applicantName, applicantEmail: `${decidedAt.getTime()}@example.test` },
            ...{ status: 'APPROVED', decidedAt, decidedBy: 'x', decisionReason: 'criteria-met' },
            appliedAt: d('2026-12-19'),
          },
        });
      expect(await see(unitId)).toMatchObject({
        applicants: 2,
        chosen: { who: 'Mia Chen +1', on: '2026-12-21' },
      });

      const next = await lease({ unitId, ...from('2027-01-04', '2027-12-31') });
      expect(await see(unitId)).toMatchObject({
        state: 'vacant',
        starts: { id: next.id, from: '2027-01-04', who: 'Alex Rivera' },
        // The others want it no less, but it is gone.
        applicants: 0,
        leftOver: { people: [{ name: 'Kim Lee' }, { name: 'Kim Lee' }] },
      });
      // Whoever applied before it began is history, once they have heard about it.
      expect(await see(unitId, d('2027-01-04'))).toMatchObject({
        lease: { id: next.id },
        starts: null,
        applicants: 0,
        applied: null,
        chosen: null,
        leftOver: { people: [{ name: 'Kim Lee' }, { name: 'Kim Lee' }] },
      });
      await client.application.updateMany({
        where: { unitId, status: { not: 'APPROVED' } },
        data: { status: 'DECLINED' },
      });
      expect(await see(unitId, d('2027-01-04'))).toMatchObject({ applicants: 0, leftOver: null });
    }));

  it('knows when somebody was last reminded, and not of one that may not have arrived', () =>
    test(async ({ lease, post, see, organizationId, client }) => {
      const { id: leaseId, unitId } = await lease(from('2026-12-01', '2027-11-30'));
      await post();
      const { id: managerId } = await client.user.create({
        data: {
          organizationId,
          role: 'MANAGER',
          name: 'Morgan',
          email: `${randomUUID()}@example.test`,
        },
      });
      const { propertyId } = await client.unit.findUniqueOrThrow({ where: { id: unitId } });
      const remind = (day: string, ...statuses: ReminderAttemptStatus[]) =>
        client.paymentReminderPreview.create({
          data: {
            ...{ organizationId, managerId, leaseId, propertyId, unitId, channel: 'EMAIL' },
            ...{ fingerprint: randomUUID(), snapshot: {}, expiresAt: d(day), dispatchedAt: d(day) },
            attempts: {
              create: statuses.map((status) => ({
                ...{ tenantId: 'tenant', recipient: `${randomUUID()}@example.test`, status },
                ...{ subject: 'Rent', body: 'Rent', provider: 'smtp' },
              })),
            },
          },
        });
      const reminded = async () => (await see(unitId)).reminded;
      for (const status of ['READY', 'SENDING', 'FAILED', 'UNCERTAIN', 'CANCELLED'] as const)
        await remind('2026-12-20', status);
      expect(await reminded()).toBeNull();
      await remind('2026-12-10', 'MOCK_RECORDED');
      expect(await reminded()).toBe('2026-12-10');
      // One of two got it.
      await remind('2026-12-11', 'FAILED', 'ACCEPTED');
      expect(await reminded()).toBe('2026-12-11');
      await remind('2026-12-12', 'DELIVERED');
      expect(await reminded()).toBe('2026-12-12');
    }));

  it('has the open repairs, papers and photos of each home', () =>
    test(async ({ lease, see, organizationId, client }) => {
      const { id, unitId } = await lease(from('2026-12-01', '2027-11-30'));
      const { propertyId } = await client.unit.findUniqueOrThrow({ where: { id: unitId } });
      const at = { organizationId, propertyId, unitId };
      const repair = (title: string, over: object) =>
        client.maintenanceRequest.create({ data: { ...at, title, ...over } });
      await repair('No heat', { priority: 'URGENT', createdAt: d('2026-12-22') });
      await repair('Window latch', {
        status: 'ASSIGNED',
        vendorName: 'Keyline',
        bookedFor: d('2027-01-06'),
        createdAt: d('2026-12-20'),
      });
      await repair('Old leak', { status: 'DONE' });
      const file = (name: string, kind: 'LEASE' | 'PHOTO' | 'ID', of: object) =>
        client.document.create({
          data: {
            organizationId,
            name,
            kind,
            storageKey: `test/${name}`,
            sizeBytes: 1,
            mimeType: 'application/pdf',
            ...of,
          },
        });
      await file('Lease.pdf', 'LEASE', { leaseId: id });
      await file('Kitchen.jpg', 'PHOTO', { unitId });
      await file('Passport.jpg', 'ID', { leaseId: id });
      const seen = await see(unitId);
      expect(
        seen.repairs.map(({ title, urgent, status, vendor, since, bookedFor }) => [
          title,
          urgent,
          status,
          vendor,
          since,
          bookedFor,
        ]),
      ).toEqual([
        ['No heat', true, 'NEW', null, '2026-12-22', null],
        ['Window latch', false, 'ASSIGNED', 'Keyline', '2026-12-20', '2027-01-06'],
      ]);
      expect(seen.files.map(({ name }) => name)).toEqual(['Lease.pdf']);
      expect(seen.photos).toBe(1);
    }));

  it('has what is broken in none of the homes with their building', () =>
    test(async ({ home, organizationId, client }) => {
      const unitId = await home();
      const { propertyId, property } = await client.unit.findUniqueOrThrow({
        where: { id: unitId },
        select: { propertyId: true, property: true },
      });
      const { ownerId, street, city, state, postalCode } = property;
      const place = { organizationId, ownerId, street, city, state, postalCode };
      const oak = await client.property.create({
        data: { ...place, name: 'Oak Row', type: 'MULTI_UNIT' },
      });
      // A house is no more than its home.
      await client.property.create({
        data: {
          ...{ ...place, name: '18 Elm Street', type: 'SINGLE_UNIT' },
          units: { create: { number: 'Whole property', isImplicit: true, status: 'VACANT' } },
        },
      });
      const repair = (title: string, over: object = {}) =>
        client.maintenanceRequest.create({
          data: { organizationId, propertyId, title, ...over },
        });
      await repair('Boiler leaks', { priority: 'URGENT', createdAt: d('2026-12-22') });
      await repair('Loose tiles', { createdAt: d('2026-12-20') });
      await repair('Gutter', { status: 'DONE' });
      await repair('Kitchen tap', { unitId });
      await repair('Fence', { propertyId: oak.id });
      const { buildings, bare } = await loadHomes(manager(organizationId), now, { client });
      const broken = ({ repairs }: Site) => repairs.map(({ title, urgent }) => [title, urgent]);
      expect(buildings.map((one) => [one.name, one.whole, broken(one)])).toEqual([
        ['18 Elm Street', false, []],
        [
          'Maple Court',
          true,
          [
            ['Boiler leaks', true],
            ['Loose tiles', false],
          ],
        ],
      ]);
      expect(buildings[1].homes[0].repairs.map(({ title }) => title)).toEqual(['Kitchen tap']);
      expect(bare.map((one) => [one.name, one.whole, broken(one)])).toEqual([
        ['Oak Row', true, [['Fence', false]]],
      ]);
      // For one home it is only what is broken there.
      const only = await loadHomes(manager(organizationId), now, { unitIds: [unitId], client });
      expect(only.buildings.map(broken)).toEqual([[]]);
    }));

  it('has what was written down about each home, and about all of its building', () =>
    test(async ({ home, organizationId, client }) => {
      const [first, second] = [await home(), await home()];
      const { propertyId } = await client.unit.findUniqueOrThrow({ where: { id: first } });
      const write = (unitId: string | null, body: string) =>
        client.note.create({
          data: { organizationId, propertyId, unitId, authorName: 'Jordan Mills', body },
        });
      await write(first, 'Quiet neighbors');
      await write(null, 'Boiler is from 2019');
      const said = ({ notes, noteCount }: Pick<Site, 'notes' | 'noteCount'>) => [
        ...[noteCount, ...notes.map(({ text }) => text)],
      ];
      const [building] = (await loadHomes(manager(organizationId), now, { client })).buildings;
      expect(said(building)).toEqual([1, 'Boiler is from 2019']);
      expect(Object.fromEntries(building.homes.map((one) => [one.id, said(one)]))).toEqual({
        [first]: [1, 'Quiet neighbors'],
        [second]: [0],
      });
    }));

  it('has what was spent this year on each home, and on a building with all of its homes', () =>
    test(async ({ home, organizationId, client }) => {
      const [first, second] = [await home(), await home()];
      const { propertyId } = await client.unit.findUniqueOrThrow({ where: { id: first } });
      const elm = await client.property.create({
        data: {
          ...{ organizationId, name: 'Elm House', type: 'SINGLE_UNIT' },
          ...{ street: '18 Elm St', city: 'Austin', state: 'TX', postalCode: '78701' },
        },
      });
      const house = await client.unit.create({
        data: { organizationId, propertyId: elm.id, number: 'Main', isImplicit: true },
      });
      const spend = (amount: string, on: string, its: { propertyId: string; unitId?: string }) =>
        client.expense.create({
          data: { ...its, organizationId, category: 'REPAIRS', amount, occurredOn: d(on) },
        });
      const at = { propertyId, unitId: first };
      await spend('0.01', '2025-12-31', at);
      await spend('0.10', '2026-01-01', at);
      await spend('1.00', '2026-12-31', at);
      await spend('9.00', '2027-01-01', at);
      await spend('40.00', '2026-03-03', { propertyId });
      await spend('7.00', '2026-03-03', { propertyId: elm.id });
      const spent = async (who: Parameters<typeof loadHomes>[0], day = now) => {
        const homes = await loadHomes(who, day, { client });
        return Object.fromEntries(
          [...homes.buildings, ...allHomes(homes)].map(({ id, spentCents }) => [id, spentCents]),
        );
      };
      expect(await spent(manager(organizationId))).toEqual({
        [first]: 110,
        [second]: 0,
        [propertyId]: 4_110,
        // A house has no costs apart from those of its property.
        [house.id]: 700,
        [elm.id]: 700,
      });
      // The year is that of the page, and up to its month.
      expect(await spent(manager(organizationId), d('2026-11-30'))).toMatchObject({
        [first]: 10,
        [propertyId]: 4_010,
      });
      expect(await spent(manager(organizationId), d('2027-01-01'))).toMatchObject({
        [first]: 900,
        [propertyId]: 900,
      });
      const other = await createLandlord(client, now);
      const theirs = await other.home();
      expect(await spent(manager(other.organizationId))).toMatchObject({ [theirs]: 0 });
    }));

  it('has what came in besides the rent this year, in the same way', () =>
    test(async ({ home, organizationId, client }) => {
      const [first, second] = [await home(), await home()];
      const { propertyId } = await client.unit.findUniqueOrThrow({ where: { id: first } });
      const elm = await client.property.create({
        data: {
          ...{ organizationId, name: 'Elm House', type: 'SINGLE_UNIT' },
          ...{ street: '18 Elm St', city: 'Austin', state: 'TX', postalCode: '78701' },
        },
      });
      const house = await client.unit.create({
        data: { organizationId, propertyId: elm.id, number: 'Main', isImplicit: true },
      });
      const earn = (amount: string, on: string, its: { propertyId: string; unitId?: string }) =>
        client.otherIncome.create({
          data: { ...its, organizationId, category: 'PARKING', amount, receivedOn: d(on) },
        });
      const at = { propertyId, unitId: first };
      await earn('0.01', '2025-12-31', at);
      await earn('0.10', '2026-01-01', at);
      await earn('1.00', '2026-12-31', at);
      await earn('9.00', '2027-01-01', at);
      await earn('40.00', '2026-03-03', { propertyId });
      await earn('7.00', '2026-03-03', { propertyId: elm.id });
      const got = async (day = now) => {
        const homes = await loadHomes(manager(organizationId), day, { client });
        const all = [...homes.buildings, ...allHomes(homes)];
        // Nothing of it is taken for a cost.
        expect(all.map(({ spentCents }) => spentCents)).toEqual(all.map(() => 0));
        return Object.fromEntries(all.map(({ id, otherIncomeCents }) => [id, otherIncomeCents]));
      };
      expect(await got()).toEqual({
        ...{ [first]: 110, [second]: 0, [propertyId]: 4_110 },
        ...{ [house.id]: 700, [elm.id]: 700 },
      });
      expect(await got(d('2026-11-30'))).toMatchObject({ [first]: 10, [propertyId]: 4_010 });
      expect(await got(d('2027-01-01'))).toMatchObject({ [first]: 900, [propertyId]: 900 });
    }));

  it('leaves out what was put away, and other people’s homes', () =>
    test(async ({ home, see, organizationId, client }) => {
      const [here, gone] = [await home(), await home()];
      await client.unit.update({ where: { id: gone }, data: { status: 'ARCHIVED' } });
      expect(await see(gone)).toBeUndefined();
      const other = await createLandlord(client, now);
      const theirs = await other.home();
      expect(await see(theirs)).toBeUndefined();
      const only = await loadHomes(manager(organizationId), now, {
        unitIds: [here, theirs],
        client,
      });
      expect(allHomes(only).map(({ id }) => id)).toEqual([here]);
      await client.property.updateMany({ where: { organizationId }, data: { archivedAt: now } });
      expect((await loadHomes(manager(organizationId), now, { client })).buildings).toEqual([]);
    }));
});
