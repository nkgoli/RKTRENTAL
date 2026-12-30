import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '@prisma/client';
import { connect } from '@/lib/db/connect';
import { IncomeError, type IncomeInput, type RepeatingIncomeInput } from '@/lib/income/core';
import {
  enterDueIncome,
  listRepeatingIncome,
  returningIncome,
  saveRepeatingIncome,
  stopRepeatingIncome,
  type RepeatingIncomeRow,
} from '@/lib/income/repeats';
import {
  countIncome,
  listIncome,
  removeIncome,
  saveIncome,
  type IncomeFilter,
} from '@/lib/income/service';
import { loadPropertyWorkspaceReturns } from '@/lib/metrics/queries';
import { resolvePeriod } from '@/lib/returns/period';
import { loadEarliestActivity, loadReturnsOverview } from '@/lib/returns/queries';
import { createLandlord, d } from './landlord';
import { rolledBack } from './rolled-back';

const now = new Date('2026-12-23T18:00:00Z');
const year = resolvePeriod('12M', now);
const everything = { skip: 0, take: 100 };
const at = (day: string) => new Date(`${day}T09:00:00Z`);
const day = (date: Date) => date.toISOString().slice(0, 10);
const removed = (what: string) => new IncomeError(`This ${what} was removed.`);

/** Maple Court, a house and an archived mill, and another landlord with a house. */
async function start(client: PrismaClient) {
  const landlord = await createLandlord(client, now);
  const { organizationId } = landlord;
  const maple = (await client.property.findFirstOrThrow({ where: { organizationId } })).id;
  const another = async (name: string, archivedAt: Date | null = null, of = organizationId) =>
    (
      await client.property.create({
        data: {
          ...{ organizationId: of, name, archivedAt, type: 'SINGLE_UNIT' },
          ...{ street: '2 Elm St', city: 'Austin', state: 'TX', postalCode: '78701' },
        },
      })
    ).id;
  const elm = await another('Elm House');
  const old = await another('Old Mill', d('2026-11-30'));
  const other = await createLandlord(client, now);
  const theirs = await another('Their House', null, other.organizationId);
  const save = (
    over: Partial<IncomeInput> = {},
    id: string | null = null,
    by = organizationId,
    when = now,
  ) =>
    saveIncome(
      by,
      id,
      {
        ...{ propertyId: maple, unitId: null, category: 'LAUNDRY', amountCents: 10_000 },
        ...{ receivedOn: d('2026-06-15'), payer: null, description: null },
        ...over,
      },
      client,
      when,
    );
  const list = (over: Partial<IncomeFilter> = {}, page = everything) =>
    listIncome(organizationId, { from: year.start, ...over }, page, client);
  const amounts = async (over: Partial<IncomeFilter> = {}, page = everything) =>
    (await list(over, page)).map(({ amountCents }) => amountCents);
  const count = (over: Partial<IncomeFilter> = {}) =>
    countIncome(organizationId, { from: year.start, ...over }, client);
  return { ...landlord, other, maple, elm, old, theirs, save, list, amounts, count };
}

/** Run after db:migrate with RUN_DB_INTEGRATION=1 and DATABASE_URL set. */
describe.skipIf(process.env.RUN_DB_INTEGRATION !== '1')('other income', () => {
  const prisma = connect();
  afterAll(() => prisma.$disconnect());

  it('is listed for a range and a property, the newest first', () =>
    rolledBack(prisma, async (client) => {
      const { maple, elm, theirs, other, save, list, amounts, count } = await start(client);
      await save({ amountCents: 1, receivedOn: d('2025-12-31') });
      await save({ amountCents: 2, receivedOn: d('2026-01-01') });
      await save({ amountCents: 3, receivedOn: d('2026-12-31'), propertyId: elm });
      // Of the same day the one entered last comes first.
      await client.otherIncome.updateMany({ data: { createdAt: d('2026-12-01') } });
      await save({ amountCents: 4, receivedOn: d('2026-12-31') });
      await save({ amountCents: 5, receivedOn: d('2027-01-01') });
      await save({ amountCents: 6, propertyId: theirs }, null, other.organizationId);

      expect(await amounts()).toEqual([5, 4, 3, 2]);
      expect(await amounts({ before: year.end })).toEqual([4, 3, 2]);
      expect(await amounts({ propertyId: elm })).toEqual([3]);
      expect(await amounts({ propertyId: maple, before: year.end })).toEqual([4, 2]);
      // Another organization's is out of reach, whatever the address says.
      expect(await amounts({ propertyId: theirs })).toEqual([]);
      expect(await amounts({}, { skip: 1, take: 2 })).toEqual([4, 3]);
      expect(await count()).toBe(4);
      expect(await count({ before: year.end, propertyId: maple })).toBe(2);
      expect((await list({ propertyId: elm }))[0]).toEqual({
        ...{ id: expect.any(String), propertyId: elm, propertyName: 'Elm House' },
        ...{ unitId: null, unitNumber: null, category: 'LAUNDRY', amountCents: 3 },
        ...{ receivedOn: d('2026-12-31'), payer: null, description: null },
        repeatingIncomeId: null,
      });
    }));

  it('is for all of a property, or for one of its homes', () =>
    rolledBack(prisma, async (client) => {
      const { organizationId, home, maple, elm, other, save, list, amounts } = await start(client);
      const [first, second] = [await home(), await home()];
      const theirs = await other.home();
      const house = await client.unit.create({
        data: { organizationId, propertyId: elm, number: 'Main', isImplicit: true },
      });
      await save({ amountCents: 1 });
      await save({ amountCents: 2, unitId: first });
      await save({ amountCents: 3, unitId: second });
      // A house is no more than its one home.
      await save({ amountCents: 4, propertyId: elm, unitId: house.id });
      const places = (await list())
        .map((row) => [row.amountCents, row.propertyName, row.unitId, row.unitNumber])
        .sort(([a], [b]) => Number(a) - Number(b));
      expect(places).toEqual([
        [1, 'Maple Court', null, null],
        [2, 'Maple Court', first, '101'],
        [3, 'Maple Court', second, '102'],
        [4, 'Elm House', null, null],
      ]);
      expect((await amounts({ propertyId: maple })).sort()).toEqual([1, 2, 3]);
      expect(await amounts({ propertyId: maple, unitId: first })).toEqual([2]);
      expect(await amounts({ unitId: theirs })).toEqual([]);

      const [wrong] = await list({ unitId: first });
      await save({ amountCents: 2, unitId: second }, wrong.id);
      expect((await amounts({ unitId: second })).sort()).toEqual([2, 3]);
      await save({ amountCents: 2 }, wrong.id);
      expect(await amounts({ unitId: second })).toEqual([3]);
      // Neither one of another landlord nor one of another property.
      for (const unitId of [theirs, 'no-such-home'])
        await expect(save({ unitId }, wrong.id)).rejects.toThrow(removed('home'));
      await expect(save({ propertyId: elm, unitId: first })).rejects.toThrow(removed('home'));
      expect((await list({ propertyId: maple })).find(({ id }) => id === wrong.id)).toEqual({
        ...{ ...wrong, unitId: null, unitNumber: null },
      });
    }));

  it('is found by what is known about it', () =>
    rolledBack(prisma, async (client) => {
      const { elm, home, save, amounts, count } = await start(client);
      const unitId = await home();
      await save({ amountCents: 125_050, payer: 'Sunrise Bakery', description: 'Space 9' });
      await save({ amountCents: 20_000, category: 'VENDING', propertyId: elm });
      await save({ amountCents: 30_000, category: 'PARKING', unitId, description: 'Sunrise side' });

      expect(await amounts({ category: 'VENDING' })).toEqual([20_000]);
      expect(await amounts({ search: 'BAKERY' })).toEqual([125_050]);
      expect((await amounts({ search: ' sunrise ' })).sort()).toEqual([125_050, 30_000].sort());
      expect(await amounts({ search: 'sunrise space' })).toEqual([125_050]);
      expect(await amounts({ search: 'sunrise elm' })).toEqual([]);
      expect(await amounts({ search: 'elm house' })).toEqual([20_000]);
      expect(await amounts({ search: 'vending machine' })).toEqual([20_000]);
      expect(await amounts({ search: 'unit 101' })).toEqual([30_000]);
      expect(await amounts({ search: '$1,250.50' })).toEqual([125_050]);
      expect(await amounts({ search: 'sunrise', category: 'PARKING' })).toEqual([30_000]);
      expect(await count({ search: 'sunrise', category: 'VENDING' })).toBe(0);
      expect(await count({ search: 'sunrise' })).toBe(2);
    }));

  it('can be put right, moved and removed, and the totals follow', () =>
    rolledBack(prisma, async (client) => {
      const { organizationId, maple, elm, save, list } = await start(client);
      const totals = async () => {
        const overview = await loadReturnsOverview(organizationId, year, client, now);
        const got = (id: string) =>
          overview.properties.find(({ propertyId }) => propertyId === id)!.metrics.incomeCents;
        return [got(maple), got(elm), overview.portfolio!.metrics.incomeCents];
      };
      await save();
      await save({ amountCents: 5_000 });
      expect(await totals()).toEqual([15_000, 0, 15_000]);

      const [wrong] = await list({ search: '100.00' });
      const right: Partial<IncomeInput> = {
        ...{ category: 'STORAGE', amountCents: 1_010, receivedOn: d('2026-07-01') },
        ...{ payer: 'Nadia Brandt', description: 'Locker 3' },
      };
      await save(right, wrong.id);
      expect((await list({ category: 'STORAGE' }))[0]).toEqual({ ...wrong, ...right });
      expect(await totals()).toEqual([6_010, 0, 6_010]);

      await save({ propertyId: elm }, wrong.id);
      expect(await totals()).toEqual([5_000, 10_000, 15_000]);
      // What was taken out of it is gone.
      expect((await list({ propertyId: elm }))[0]).toMatchObject({
        ...{ payer: null, description: null },
      });

      await removeIncome(organizationId, wrong.id, client);
      expect(await totals()).toEqual([5_000, 0, 5_000]);
      // Someone else was faster: nothing comes back, and a second removal is fine.
      await expect(save({}, wrong.id)).rejects.toThrow(removed('income'));
      await removeIncome(organizationId, wrong.id, client);
      expect(await list()).toHaveLength(1);
    }));

  it('counts for its home in full, and that of the property by rent', () =>
    rolledBack(prisma, async (client) => {
      const { organizationId, maple, home, lease, pay, save } = await start(client);
      const [large, small, gone] = [await home(), await home(), await home()];
      const before = await lease({ unitId: gone, status: 'ENDED' });
      await pay(before.id, '250.00', '2026-02-01');
      await client.unit.update({ where: { id: gone }, data: { status: 'ARCHIVED' } });
      await lease({ unitId: large, monthlyRent: '3000.00' });
      const { id } = await lease({ unitId: small, monthlyRent: '1000.00' });
      await pay(id, '1000.00', '2026-06-01');
      await save({ amountCents: 40_000 });
      await save({ amountCents: 7_000, unitId: small, category: 'PARKING' });
      await save({ amountCents: 2_000, unitId: small, category: 'FEES' });
      await save({ amountCents: 500, unitId: gone });
      const own = (await loadPropertyWorkspaceReturns(organizationId, maple, year, client, now))!;
      const of = (id?: string) => {
        const returns = id ? own.units.find(({ unitId }) => unitId === id)! : own.property;
        const { metrics, collectedCents, sharedIncomeCents, otherIncome } = returns;
        return {
          income: metrics.incomeCents,
          rent: collectedCents,
          shared: sharedIncomeCents,
          alone: otherIncome.map(({ category, amountCents }) => `${category} ${amountCents}`),
        };
      };
      expect(of()).toEqual({
        ...{ income: 149_500, rent: 100_000, shared: 0 },
        alone: ['LAUNDRY 40500', 'PARKING 7000', 'FEES 2000'],
      });
      // In the report on all properties the rent of the home that is archived counts as well.
      expect(own.report.metrics.incomeCents).toBe(149_500 + 25_000);
      expect(of(large)).toEqual({ income: 30_000, rent: 0, shared: 30_000, alone: [] });
      expect(of(small)).toEqual({
        ...{ income: 100_000 + 9_000 + 10_000, rent: 100_000, shared: 10_000 },
        alone: ['PARKING 7000', 'FEES 2000'],
      });
      expect(of(gone)).toEqual({
        ...{ income: 25_500, rent: 25_000, shared: 0, alone: ['LAUNDRY 500'] },
      });
    }));

  it('belongs to one organization', () =>
    rolledBack(prisma, async (client) => {
      const { organizationId, other, theirs, save, list } = await start(client);
      await expect(save({ propertyId: theirs })).rejects.toThrow(removed('property'));
      await save({ propertyId: theirs, amountCents: 900 }, null, other.organizationId);
      await save();
      const { otherIncome } = await loadReturnsOverview(organizationId, year, client, now);
      expect(otherIncome.map(({ amountCents }) => amountCents)).toEqual([10_000]);
      const [mine] = await list();
      await expect(save({ propertyId: theirs }, mine.id)).rejects.toThrow(removed('property'));
      await expect(
        save({ propertyId: theirs, amountCents: 1 }, mine.id, other.organizationId),
      ).rejects.toThrow(removed('income'));
      await removeIncome(other.organizationId, mine.id, client);
      expect(await list()).toEqual([mine]);
    }));

  it('of an archived property stays with it, and out of the portfolio', () =>
    rolledBack(prisma, async (client) => {
      const { organizationId, maple, old, save, list, amounts } = await start(client);
      await save({ amountCents: 7_000, receivedOn: d('2026-03-10') });
      await save({ amountCents: 900, propertyId: old, receivedOn: d('2023-03-10') });
      await save({ amountCents: 500, propertyId: old, category: 'PARKING' });

      expect(await amounts()).toEqual([7_000]);
      expect(await amounts({ propertyId: old })).toEqual([500]);
      // It can still be put right.
      const [last] = await list({ propertyId: old });
      await save({ propertyId: old, amountCents: 550, category: 'PARKING' }, last.id);

      // Every figure of the portfolio leaves it out alike.
      const overview = await loadReturnsOverview(organizationId, year, client, now);
      const sum = (rows: { incomeCents: number }[]) =>
        rows.reduce((total, { incomeCents }) => total + incomeCents, 0);
      expect(overview.portfolio!.metrics.incomeCents).toBe(7_000);
      expect([sum(overview.monthly), sum(overview.yearly)]).toEqual([7_000, 7_000]);
      expect(overview.otherIncome).toEqual([
        { category: 'LAUNDRY', label: 'Laundry', amountCents: 7_000 },
      ]);
      // The records begin with it where there is nothing earlier.
      const first = (propertyId?: string) =>
        loadEarliestActivity(organizationId, propertyId, client);
      expect(await first()).toEqual(d('2026-03-01'));
      expect(await first(maple)).toEqual(d('2026-03-01'));
      expect(await first(old)).toEqual(d('2023-03-01'));

      // Its own page goes on as before.
      const own = await loadPropertyWorkspaceReturns(organizationId, old, year, client, now);
      expect(own!.property.metrics.incomeCents).toBe(550);
    }));

  it('adds up to the totals above it', () =>
    rolledBack(prisma, async (client) => {
      const { organizationId, maple, elm, old, save, list } = await start(client);
      for (const [index, propertyId] of [maple, elm, old, maple, elm].entries())
        for (const [category, on] of [
          ['LAUNDRY', '2026-01-01'],
          ['PARKING', '2026-12-31'],
          ['OTHER', '2025-12-31'],
          ['FEES', '2027-01-01'],
        ] as const)
          await save({
            ...{ propertyId, category, amountCents: 10_001 + index * 37, receivedOn: d(on) },
          });
      const overview = await loadReturnsOverview(organizationId, year, client, now);
      const rows = await list({ before: year.end });
      const total = (of: (row: (typeof rows)[number]) => boolean = () => true) =>
        rows.filter(of).reduce((sum, { amountCents }) => sum + amountCents, 0);
      expect(total()).toBeGreaterThan(80_000);
      expect(overview.portfolio!.metrics.incomeCents).toBe(total());
      const kinds = overview.otherIncome.map(({ category, amountCents }) => [
        ...[category, amountCents],
      ]);
      expect(Object.fromEntries(kinds)).toEqual({
        LAUNDRY: total(({ category }) => category === 'LAUNDRY'),
        PARKING: total(({ category }) => category === 'PARKING'),
      });
      const own = await loadPropertyWorkspaceReturns(organizationId, elm, year, client, now);
      expect(own!.property.metrics.incomeCents).toBe(total(({ propertyId }) => propertyId === elm));
    }));
});

/** What its form sends when nothing is changed. */
const formOf = (income: RepeatingIncomeRow): RepeatingIncomeInput => ({
  propertyId: income.propertyId,
  unitId: income.unitId,
  category: income.category,
  amountCents: income.amountCents,
  payer: income.payer,
  description: income.description,
  everyMonths: income.everyMonths,
  nextOn: income.nextOn,
  endsOn: income.endsOn,
});

describe.skipIf(process.env.RUN_DB_INTEGRATION !== '1')('other income that repeats', () => {
  const prisma = connect();
  const organizations: string[] = [];
  afterAll(async () => {
    await prisma.organization.deleteMany({ where: { id: { in: organizations } } });
    await prisma.$disconnect();
  });
  afterEach(() => vi.restoreAllMocks());

  /** A landlord who lets a parking space to a bakery for $120 a month. */
  async function letting(client: PrismaClient) {
    const landlord = await start(client);
    const { organizationId, elm } = landlord;
    const save = (over: Partial<IncomeInput> = {}, id: string | null = null, when = now) =>
      landlord.save(
        {
          ...{ category: 'PARKING', amountCents: 12_000, receivedOn: d('2026-10-15') },
          ...{ everyMonths: 1, payer: 'Sunrise Bakery', description: 'Space 9' },
          ...over,
        },
        id,
        organizationId,
        when,
      );
    /** All that was entered: its day, amount and property, the first one first. */
    const entered = async () =>
      (
        await client.otherIncome.findMany({
          where: { organizationId },
          orderBy: { receivedOn: 'asc' },
        })
      ).map(({ receivedOn, amount, propertyId }) =>
        [day(receivedOn), Number(amount), propertyId === elm && 'Elm'].filter(Boolean).join(' '),
      );
    const enter = (when: string) => enterDueIncome({ organizationId, client, now: at(when) });
    const running = async () => {
      const rows = await listRepeatingIncome(organizationId, {}, client);
      return rows.map(({ nextOn, amountCents }) => `${day(nextOn)} ${amountCents / 100}`);
    };
    const only = async () => (await listRepeatingIncome(organizationId, {}, client))[0]!;
    const change = async (over: Partial<RepeatingIncomeInput> = {}, when = now) => {
      const income = await only();
      const input = { ...formOf(income), ...over };
      await saveRepeatingIncome(organizationId, income.id, input, client, when);
    };
    return { ...landlord, save, entered, enter, running, only, change };
  }

  it('is entered for every time since the first one, and then whenever it is due', () =>
    rolledBack(prisma, async (client) => {
      const { organizationId, maple, list, save, entered, enter, running } = await letting(client);
      await save();
      expect(await entered()).toEqual(['2026-10-15 120', '2026-11-15 120', '2026-12-15 120']);
      expect(await running()).toEqual(['2027-01-15 120']);
      // All of it is one that comes back, and looks like the first one.
      const [income] = await listRepeatingIncome(organizationId, { propertyId: maple }, client);
      expect(income).toMatchObject({
        ...{ propertyName: 'Maple Court', unitNumber: null, payer: 'Sunrise Bakery' },
        ...{ everyMonths: 1, startsOn: d('2026-10-15'), endsOn: null },
      });
      for (const row of await list())
        expect(row).toMatchObject({
          ...{ propertyId: maple, category: 'PARKING', payer: 'Sunrise Bakery' },
          ...{ description: 'Space 9', repeatingIncomeId: income!.id },
        });

      await enter('2027-01-14');
      expect(await entered()).toHaveLength(3);
      await enter('2027-01-15');
      await enter('2027-01-15');
      expect((await entered()).slice(3)).toEqual(['2027-01-15 120']);
      // Nobody looked for a while.
      await enter('2027-03-20');
      expect((await entered()).slice(4)).toEqual(['2027-02-15 120', '2027-03-15 120']);
      expect(await running()).toEqual(['2027-04-15 120']);
    }));

  it('is put right one at a time, or from its next time on', () =>
    rolledBack(prisma, async (client) => {
      const { organizationId, elm, list, save, entered, enter, running, change, only } =
        await letting(client);
      await save();
      const first = (await list()).at(-1)!.id;
      // They paid more once. It goes on repeating as it did, whatever the form says.
      await save({ amountCents: 15_000, everyMonths: 12 }, first);
      expect(await running()).toEqual(['2027-01-15 120']);
      expect(await entered()).toEqual(['2026-10-15 150', '2026-11-15 120', '2026-12-15 120']);

      await change({ amountCents: 13_000, payer: 'New Bakery', description: null });
      expect(await entered()).toHaveLength(3);
      await enter('2027-01-15');
      expect((await entered()).at(-1)).toBe('2027-01-15 130');
      expect((await list({ from: d('2027-01-01') }))[0]).toMatchObject({
        ...{ payer: 'New Bakery', description: null },
      });

      // For the other property, once a year, on another day, and one last time.
      const house = await client.unit.create({
        data: { organizationId, propertyId: elm, number: 'Main', isImplicit: true },
      });
      await change(
        {
          ...{ propertyId: elm, unitId: house.id, everyMonths: 12 },
          ...{ nextOn: d('2027-02-01'), endsOn: d('2028-02-01') },
        },
        at('2027-01-20'),
      );
      expect(await only()).toMatchObject({
        ...{ propertyName: 'Elm House', unitId: null, startsOn: d('2027-02-01') },
      });
      await enter('2028-03-01');
      expect((await entered()).slice(4)).toEqual(['2027-02-01 130 Elm', '2028-02-01 130 Elm']);
      // It is over.
      expect(await running()).toEqual([]);
      await enter('2031-01-01');
      expect(await entered()).toHaveLength(6);
      expect(await client.repeatingIncome.count({ where: { organizationId } })).toBe(1);
    }));

  it('stays on the 31st when it is changed before a shorter month', () =>
    rolledBack(prisma, async (client) => {
      const { save, entered, enter, change } = await letting(client);
      await save({ receivedOn: d('2026-12-31') }, null, at('2026-12-31'));
      await enter('2027-01-31');
      await change({ amountCents: 14_000 }, at('2027-02-01'));
      await enter('2027-03-31');
      expect(await entered()).toEqual([
        ...['2026-12-31 120', '2027-01-31 120', '2027-02-28 140', '2027-03-31 140'],
      ]);
    }));

  it('stops, and what was entered stays', () =>
    rolledBack(prisma, async (client) => {
      const { organizationId, list, save, entered, enter, running, change, only } =
        await letting(client);
      await save();
      const income = await only();
      const { id } = income;
      await stopRepeatingIncome(organizationId, id, client, now);
      expect(await running()).toEqual([]);
      await enter('2027-06-01');
      expect(await entered()).toHaveLength(3);
      const row = await client.repeatingIncome.findUniqueOrThrow({ where: { id } });
      expect(row).toMatchObject({ nextOn: null, endsOn: d('2026-12-23') });
      // Somebody else had it open.
      await expect(
        saveRepeatingIncome(organizationId, id, formOf(income), client, now),
      ).rejects.toThrow(new IncomeError('This income no longer repeats.'));
      await stopRepeatingIncome(organizationId, id, client, at('2027-01-01'));
      expect(await client.repeatingIncome.findUnique({ where: { id } })).toEqual(row);

      // It can begin again, from any of them, and goes on when one of them is removed.
      const [last, before] = await list();
      await save({ receivedOn: d('2026-12-20') }, last.id);
      expect(await running()).toEqual(['2027-01-20 120']);
      await change({ amountCents: 9_900 });
      await removeIncome(organizationId, before.id, client);
      await enter('2027-01-20');
      expect(await entered()).toEqual(['2026-10-15 120', '2026-12-20 120', '2027-01-20 99']);
    }));

  it('rests while its property or its home is archived', () =>
    rolledBack(prisma, async (client) => {
      const { organizationId, home, maple, elm, save, entered, enter, running, change, only } =
        await letting(client);
      const unitId = await home();
      await save({ unitId });
      expect(await only()).toMatchObject({ unitId, unitNumber: '101' });
      const listed = async (where: { propertyId?: string; unitId?: string }) =>
        (await listRepeatingIncome(organizationId, where, client)).length;
      const archive = {
        home: (status: 'ARCHIVED' | 'VACANT') =>
          client.unit.update({ where: { id: unitId }, data: { status } }),
        property: (archivedAt: Date | null) =>
          client.property.update({ where: { id: maple }, data: { archivedAt } }),
      };
      const of = { propertyId: maple, unitId };
      await archive.home('ARCHIVED');
      await enter('2027-01-20');
      expect([await entered(), await running()].map((rows) => rows.length)).toEqual([3, 0]);
      // Its own page still shows it.
      expect([await listed({ propertyId: maple }), await listed(of)]).toEqual([0, 1]);
      await archive.home('VACANT');
      await archive.property(now);
      await enter('2027-01-20');
      expect([await entered(), await running()].map((rows) => rows.length)).toEqual([3, 0]);
      expect([await listed({ propertyId: maple }), await listed(of)]).toEqual([1, 1]);
      await archive.property(null);
      await enter('2027-01-20');
      expect((await entered()).slice(3)).toEqual(['2027-01-15 120']);

      // From its next time on it is for all of the property.
      await change({ unitId: null }, at('2027-01-20'));
      await enter('2027-02-15');
      const homes = await client.otherIncome.findMany({
        ...{ where: { organizationId }, orderBy: { receivedOn: 'asc' }, select: { unitId: true } },
      });
      expect(homes.map((row) => row.unitId)).toEqual([unitId, unitId, unitId, unitId, null]);
      await expect(change({ propertyId: elm, unitId }, at('2027-02-20'))).rejects.toThrow(
        removed('home'),
      );
    }));

  it('belongs to one landlord', () =>
    rolledBack(prisma, async (client) => {
      const mine = await letting(client);
      const theirs = await letting(client);
      await mine.save();
      await theirs.save({ amountCents: 5_000 });
      const income = await theirs.only();
      const { id } = income;
      const input = { ...formOf(income), propertyId: mine.maple };
      await expect(
        saveRepeatingIncome(mine.organizationId, id, input, client, now),
      ).rejects.toThrow(new IncomeError('This income no longer repeats.'));
      await expect(
        saveRepeatingIncome(theirs.organizationId, id, input, client, now),
      ).rejects.toThrow(removed('property'));
      await stopRepeatingIncome(mine.organizationId, id, client, now);
      expect(await theirs.running()).toEqual(['2027-01-15 50']);
      const rows = await listRepeatingIncome(mine.organizationId, {}, client);
      const known = await returningIncome(mine.organizationId, rows, '2026-12', client);
      expect([...known.keys()]).toEqual([mine.maple]);

      // One landlord's page enters nobody else's; the hourly round enters all of it.
      const both = async () =>
        [await mine.entered(), await theirs.entered()].map((rows) => rows.length);
      await mine.enter('2027-01-15');
      expect(await both()).toEqual([4, 3]);
      await enterDueIncome({ client, now: at('2027-01-15') });
      expect(await both()).toEqual([4, 4]);
    }));

  it('doesn’t keep the rest from being entered when something goes wrong with it', () =>
    rolledBack(prisma, async (client) => {
      const { organizationId, save, entered } = await letting(client);
      await save();
      await save({ amountCents: 5_000, receivedOn: d('2026-12-20') });
      const said = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      let calls = 0;
      const shaky = new Proxy(client, {
        get: (target, key) =>
          key === '$transaction' && ++calls === 1
            ? () => Promise.reject(new Error('connection lost'))
            : Reflect.get(target, key),
      });
      await enterDueIncome({ organizationId, client: shaky, now: at('2027-01-20') });
      expect((await entered()).slice(4)).toEqual(['2027-01-20 50']);
      expect(said).toHaveBeenCalledExactlyOnceWith(
        'Repeating income could not be entered',
        new Error('connection lost'),
      );
      await enterDueIncome({ organizationId, client, now: at('2027-01-20') });
      expect((await entered()).slice(4)).toEqual(['2027-01-15 120', '2027-01-20 50']);
    }));

  it('is known by month and by home: what came back, and what is still to come', () =>
    rolledBack(prisma, async (client) => {
      const { organizationId, home, maple, elm, save } = await letting(client);
      const own = await home();
      await save({ receivedOn: d('2026-11-15') });
      await save({ propertyId: elm, category: 'FEES', everyMonths: 12, amountCents: 90_000 });
      await save({ category: 'LAUNDRY', everyMonths: null });
      await save({ receivedOn: d('2026-12-20'), unitId: own, amountCents: 700, everyMonths: 12 });
      const rows = await listRepeatingIncome(organizationId, {}, client);
      const known = (
        month: string,
        running = rows,
        of?: (where: { propertyId: string; unitId: string | null }) => string,
      ) => returningIncome(organizationId, running, month, client, of);
      const months = Array.from({ length: 11 }, (_, index) => [
        ...[`2027-${String(index + 1).padStart(2, '0')}`, 12_000],
      ]);
      const all = await known('2026-12');
      expect(all.get(maple)).toEqual({
        entered: { PARKING: { '2026-11': 12_000, '2026-12': 12_700 } },
        due: { PARKING: Object.fromEntries(months) },
      });
      expect(all.get(elm)).toEqual({
        entered: { FEES: { '2026-10': 90_000 } },
        due: { FEES: { '2027-10': 90_000 } },
      });
      const apart = await known('2026-12', rows, ({ unitId, propertyId }) => unitId ?? propertyId);
      expect(apart.get(own)).toEqual({ entered: { PARKING: { '2026-12': 700 } }, due: {} });
      expect(apart.get(maple)!.entered.PARKING).toEqual({ '2026-11': 12_000, '2026-12': 12_000 });
      // What stopped still came back until now, and nothing is older than a year.
      expect((await known('2027-11', [])).get(maple)).toEqual({
        entered: { PARKING: { '2026-12': 12_700 } },
        due: {},
      });
    }));

  it('is entered once, although several servers look at the same time', async () => {
    const { organizationId, other, save, entered, running, only, change } = await letting(prisma);
    organizations.push(organizationId, other.organizationId);
    await save();
    const enter = (when: string) =>
      enterDueIncome({ organizationId, client: prisma, now: at(when) });
    await Promise.all(Array.from({ length: 4 }, () => enter('2027-02-20')));
    expect((await entered()).slice(3)).toEqual(['2027-01-15 120', '2027-02-15 120']);
    expect(await running()).toEqual(['2027-03-15 120']);
    // Also while somebody changes it.
    const { nextOn } = await only();
    await Promise.all([
      enter('2027-03-15'),
      change({ nextOn, amountCents: 12_000, description: 'Space 10' }, at('2027-03-15')),
      enter('2027-03-15'),
    ]);
    expect((await entered()).slice(5)).toEqual(['2027-03-15 120']);
    expect(await running()).toEqual(['2027-04-15 120']);
  });
});
