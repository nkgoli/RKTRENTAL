import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '@prisma/client';
import { connect } from '@/lib/db/connect';
import { ExpenseError, type ExpenseInput, type RepeatingInput } from '@/lib/expenses/core';
import {
  enterDueCosts,
  listRepeating,
  returningCosts,
  saveRepeating,
  stopRepeating,
  type RepeatingRow,
} from '@/lib/expenses/repeats';
import { listExpenses, removeExpense, saveExpense } from '@/lib/expenses/service';
import { createLandlord, d } from './landlord';
import { rolledBack } from './rolled-back';

const now = new Date('2026-12-23T18:00:00Z');
const at = (day: string) => new Date(`${day}T09:00:00Z`);
const day = (date: Date) => date.toISOString().slice(0, 10);
/** What its form sends when nothing is changed. */
const formOf = (cost: RepeatingRow): RepeatingInput => ({
  propertyId: cost.propertyId,
  unitId: cost.unitId,
  category: cost.category,
  amountCents: cost.amountCents,
  vendor: cost.vendor,
  description: cost.description,
  everyMonths: cost.everyMonths,
  nextOn: cost.nextOn,
  endsOn: cost.endsOn,
});

/** Run after db:migrate with RUN_DB_INTEGRATION=1 and DATABASE_URL set. */
describe.skipIf(process.env.RUN_DB_INTEGRATION !== '1')('a cost that repeats', () => {
  const prisma = connect();
  const organizations: string[] = [];
  afterAll(async () => {
    await prisma.organization.deleteMany({ where: { id: { in: organizations } } });
    await prisma.$disconnect();
  });
  afterEach(() => vi.restoreAllMocks());

  /** A landlord with two properties, who pays $120 a month to an association. */
  async function start(client: PrismaClient) {
    const landlord = await createLandlord(client, now);
    const { organizationId } = landlord;
    const maple = (await client.property.findFirstOrThrow({ where: { organizationId } })).id;
    const elm = (
      await client.property.create({
        data: {
          organizationId,
          name: 'Elm House',
          type: 'SINGLE_UNIT',
          street: '2 Elm St',
          city: 'Austin',
          state: 'TX',
          postalCode: '78701',
        },
      })
    ).id;
    const dues: ExpenseInput = {
      propertyId: maple,
      unitId: null,
      category: 'HOA',
      amountCents: 12_000,
      occurredOn: d('2026-10-15'),
      everyMonths: 1,
      vendor: 'Maple HOA',
      description: 'Dues',
    };
    const save = (over: Partial<ExpenseInput> = {}, id: string | null = null, when = now) =>
      saveExpense(organizationId, id, { ...dues, ...over }, client, when);
    /** Every cost: its day, amount and property, the first one first. */
    const entered = async () =>
      (
        await client.expense.findMany({ where: { organizationId }, orderBy: { occurredOn: 'asc' } })
      ).map(({ occurredOn, amount, propertyId }) =>
        [day(occurredOn), Number(amount), propertyId === elm && 'Elm'].filter(Boolean).join(' '),
      );
    const enter = (when: string) => enterDueCosts({ organizationId, client, now: at(when) });
    const running = async () => {
      const costs = await listRepeating(organizationId, {}, client);
      return costs.map(({ nextOn, amountCents }) => `${day(nextOn)} ${amountCents / 100}`);
    };
    const only = async () => (await listRepeating(organizationId, {}, client))[0]!;
    const change = async (over: Partial<RepeatingInput> = {}, when = now) => {
      const cost = await only();
      await saveRepeating(organizationId, cost.id, { ...formOf(cost), ...over }, client, when);
    };
    return { ...landlord, maple, elm, save, entered, enter, running, only, change };
  }

  it('is entered for every time since the first one, and then whenever it is due', () =>
    rolledBack(prisma, async (client) => {
      const { organizationId, maple, save, entered, enter, running } = await start(client);
      const id = await save();
      expect(await entered()).toEqual(['2026-10-15 120', '2026-11-15 120', '2026-12-15 120']);
      expect(await running()).toEqual(['2027-01-15 120']);
      // All of them are one cost that comes back, and look like the first one.
      const rows = await listExpenses(
        organizationId,
        { from: d('2026-01-01') },
        { skip: 0, take: 9 },
        client,
      );
      const [cost] = await listRepeating(organizationId, { propertyId: maple }, client);
      expect(rows.at(-1)!.id).toBe(id);
      for (const row of rows)
        expect(row).toMatchObject({
          propertyId: maple,
          category: 'HOA',
          vendor: 'Maple HOA',
          description: 'Dues',
          repeatingCostId: cost!.id,
          receipts: [],
        });

      await enter('2027-01-14');
      expect(await entered()).toHaveLength(3);
      await enter('2027-01-15');
      await enter('2027-01-15');
      expect((await entered()).slice(3)).toEqual(['2027-01-15 120']);
      expect(await running()).toEqual(['2027-02-15 120']);
      // Nobody looked for a while.
      await enter('2027-04-20');
      expect((await entered()).slice(4)).toEqual([
        '2027-02-15 120',
        '2027-03-15 120',
        '2027-04-15 120',
      ]);
    }));

  it('can begin on a day that is still to come', () =>
    rolledBack(prisma, async (client) => {
      const { save, entered, enter, running } = await start(client);
      await save({ occurredOn: d('2027-03-31'), everyMonths: 3 });
      expect(await entered()).toEqual(['2027-03-31 120']);
      expect(await running()).toEqual(['2027-06-30 120']);
      await enter('2027-12-31');
      expect(await entered()).toEqual([
        '2027-03-31 120',
        '2027-06-30 120',
        '2027-09-30 120',
        '2027-12-31 120',
      ]);
    }));

  it('is put right one at a time, or from its next time on', () =>
    rolledBack(prisma, async (client) => {
      const { organizationId, elm, save, entered, enter, running, change, only } =
        await start(client);
      const first = await save();
      // One of them was more. It goes on repeating as it did, whatever the form says.
      await save({ amountCents: 15_000, everyMonths: 12 }, first);
      expect(await running()).toEqual(['2027-01-15 120']);
      expect(await entered()).toEqual(['2026-10-15 150', '2026-11-15 120', '2026-12-15 120']);

      await change({ amountCents: 13_000, vendor: 'New HOA', description: null });
      expect(await entered()).toHaveLength(3);
      await enter('2027-01-15');
      expect((await entered()).at(-1)).toBe('2027-01-15 130');
      expect(await client.expense.findFirst({ where: { occurredOn: d('2027-01-15') } })).toEqual(
        expect.objectContaining({ vendor: 'New HOA', description: null }),
      );

      // For the other property, once a year, on another day, and one last time.
      await change(
        { propertyId: elm, everyMonths: 12, nextOn: d('2027-02-01'), endsOn: d('2028-02-01') },
        at('2027-01-20'),
      );
      expect(await only()).toMatchObject({ propertyName: 'Elm House', startsOn: d('2027-02-01') });
      await enter('2027-12-31');
      expect((await entered()).slice(4)).toEqual(['2027-02-01 130 Elm']);
      expect(await running()).toEqual(['2028-02-01 130']);
      await enter('2028-03-01');
      expect((await entered()).slice(5)).toEqual(['2028-02-01 130 Elm']);
      // It is over.
      expect(await running()).toEqual([]);
      await enter('2031-01-01');
      expect(await entered()).toHaveLength(6);
      expect(await client.repeatingCost.count({ where: { organizationId } })).toBe(1);
    }));

  it('that is changed to today is entered right away', () =>
    rolledBack(prisma, async (client) => {
      const { save, entered, running, change } = await start(client);
      await save();
      await change({ nextOn: d('2026-12-23') });
      expect((await entered()).slice(3)).toEqual(['2026-12-23 120']);
      expect(await running()).toEqual(['2027-01-23 120']);
    }));

  it('stays on the 31st when it is changed before a shorter month', () =>
    rolledBack(prisma, async (client) => {
      const { save, entered, enter, change } = await start(client);
      await save({ occurredOn: d('2026-12-31') });
      await enter('2027-01-31');
      // The next one is on February 28, or they skip it.
      await change({ amountCents: 14_000 }, at('2027-02-01'));
      await enter('2027-03-31');
      await change({ nextOn: d('2027-06-30') }, at('2027-04-01'));
      await enter('2027-07-31');
      expect(await entered()).toEqual([
        '2026-12-31 120',
        '2027-01-31 120',
        '2027-02-28 140',
        '2027-03-31 140',
        '2027-06-30 140',
        '2027-07-31 140',
      ]);
      // On another day it is one of that day.
      await change({ nextOn: d('2027-08-30') }, at('2027-08-01'));
      await enter('2027-10-31');
      expect((await entered()).slice(6)).toEqual([
        '2027-08-30 140',
        '2027-09-30 140',
        '2027-10-30 140',
      ]);
    }));

  it('is entered once, although a form from yesterday is saved today', () =>
    rolledBack(prisma, async (client) => {
      const { save, entered, enter, running, change, only } = await start(client);
      await save();
      const { nextOn } = await only();
      await enter('2027-01-15');
      await change({ nextOn, amountCents: 13_000 }, at('2027-01-15'));
      expect((await entered()).slice(3)).toEqual(['2027-01-15 120']);
      expect(await running()).toEqual(['2027-02-15 130']);
    }));

  it('stops, and what was entered stays', () =>
    rolledBack(prisma, async (client) => {
      const { organizationId, save, entered, enter, running, change, only } = await start(client);
      const first = await save();
      const cost = await only();
      const { id } = cost;
      await stopRepeating(organizationId, id, client, now);
      expect(await running()).toEqual([]);
      await enter('2027-06-01');
      expect(await entered()).toHaveLength(3);
      const row = await client.repeatingCost.findUniqueOrThrow({ where: { id } });
      expect(row).toMatchObject({ nextOn: null, endsOn: d('2026-12-23') });
      // Somebody else had it open.
      await expect(saveRepeating(organizationId, id, formOf(cost), client, now)).rejects.toThrow(
        new ExpenseError('This cost no longer repeats.'),
      );
      await stopRepeating(organizationId, id, client, at('2027-01-01'));
      expect(await client.repeatingCost.findUnique({ where: { id } })).toEqual(row);

      // It can begin again, from any of them.
      await save({ occurredOn: d('2026-12-20') }, first);
      expect(await running()).toEqual(['2027-01-20 120']);
      expect(await entered()).toEqual(['2026-11-15 120', '2026-12-15 120', '2026-12-20 120']);
      await change({ amountCents: 9_900 });
      expect(await running()).toEqual(['2027-01-20 99']);
    }));

  it('goes on when one of its costs is removed', () =>
    rolledBack(prisma, async (client) => {
      const { organizationId, save, entered, enter } = await start(client);
      await removeExpense(organizationId, await save(), client);
      expect(await entered()).toEqual(['2026-11-15 120', '2026-12-15 120']);
      await enter('2027-01-15');
      expect((await entered()).at(-1)).toBe('2027-01-15 120');
    }));

  it('rests while its property is archived', () =>
    rolledBack(prisma, async (client) => {
      const { organizationId, maple, save, entered, enter, running } = await start(client);
      await save();
      const archive = (archivedAt: Date | null) =>
        client.property.update({ where: { id: maple }, data: { archivedAt } });
      await archive(now);
      await enter('2027-02-20');
      expect(await entered()).toHaveLength(3);
      expect(await running()).toEqual([]);
      // Its own page still shows it.
      expect(await listRepeating(organizationId, { propertyId: maple }, client)).toHaveLength(1);
      await archive(null);
      await enter('2027-02-20');
      expect((await entered()).slice(3)).toEqual(['2027-01-15 120', '2027-02-15 120']);
    }));

  it('can be for one home, and rests while that one is archived', () =>
    rolledBack(prisma, async (client) => {
      const { organizationId, home, maple, elm, save, entered, enter, running, change, only } =
        await start(client);
      const [first, second] = [await home(), await home()];
      await save({ unitId: first });
      const homes = async () =>
        (
          await client.expense.findMany({
            where: { organizationId },
            orderBy: { occurredOn: 'asc' },
          })
        ).map(({ unitId }) => unitId);
      expect(await homes()).toEqual([first, first, first]);
      expect(await only()).toMatchObject({ unitId: first, unitNumber: '101' });
      const listed = async (where: { propertyId?: string; unitId?: string }) =>
        (await listRepeating(organizationId, where, client)).length;
      const of = { propertyId: maple, unitId: first };
      expect([await listed(of), await listed({ ...of, unitId: second })]).toEqual([1, 0]);

      const archive = (status: 'ARCHIVED' | 'VACANT') =>
        client.unit.update({ where: { id: first }, data: { status } });
      await archive('ARCHIVED');
      await enter('2027-01-20');
      expect(await entered()).toHaveLength(3);
      expect(await running()).toEqual([]);
      expect(await listed({ propertyId: maple })).toBe(0);
      // Its own page still shows it.
      expect(await listed(of)).toBe(1);
      await archive('VACANT');
      await enter('2027-01-20');
      expect((await homes()).slice(3)).toEqual([first]);

      // From its next time on it is for the other one, and then for all of them.
      await change({ unitId: second }, at('2027-01-20'));
      await enter('2027-02-15');
      await change({ unitId: null }, at('2027-02-20'));
      await enter('2027-03-15');
      expect((await homes()).slice(4)).toEqual([second, null]);
      await expect(change({ propertyId: elm, unitId: second }, at('2027-03-20'))).rejects.toThrow(
        new ExpenseError('This home was removed.'),
      );
      // A house is no more than its one home.
      const { id } = await client.unit.create({
        data: { organizationId, propertyId: elm, number: 'Main', isImplicit: true },
      });
      await change({ propertyId: elm, unitId: id }, at('2027-03-20'));
      expect(await only()).toMatchObject({ propertyId: elm, unitId: null });
    }));

  it('belongs to one landlord', () =>
    rolledBack(prisma, async (client) => {
      const mine = await start(client);
      const theirs = await start(client);
      await mine.save();
      await theirs.save({ amountCents: 5_000 });
      const { id, ...cost } = await theirs.only();
      const input = { ...formOf({ id, ...cost }), propertyId: mine.maple };
      await expect(saveRepeating(mine.organizationId, id, input, client, now)).rejects.toThrow(
        new ExpenseError('This cost no longer repeats.'),
      );
      await expect(saveRepeating(theirs.organizationId, id, input, client, now)).rejects.toThrow(
        new ExpenseError('This property was removed.'),
      );
      await stopRepeating(mine.organizationId, id, client, now);
      expect(await theirs.running()).toEqual(['2027-01-15 50']);

      // One landlord's page enters nobody else's; the hourly round enters all of them.
      await mine.enter('2027-01-15');
      expect([await mine.entered(), await theirs.entered()].map((rows) => rows.length)).toEqual([
        4, 3,
      ]);
      await enterDueCosts({ client, now: at('2027-01-15') });
      expect(await theirs.entered()).toHaveLength(4);
      expect(await mine.entered()).toHaveLength(4);
    }));

  it('doesn’t keep the others from being entered when something goes wrong with it', () =>
    rolledBack(prisma, async (client) => {
      const { organizationId, save, entered } = await start(client);
      await save();
      await save({ amountCents: 5_000, occurredOn: d('2026-12-20') });
      const said = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      let calls = 0;
      const shaky = new Proxy(client, {
        get: (target, key) =>
          key === '$transaction' && ++calls === 1
            ? () => Promise.reject(new Error('connection lost'))
            : Reflect.get(target, key),
      });
      await enterDueCosts({ organizationId, client: shaky, now: at('2027-01-20') });
      expect((await entered()).slice(4)).toEqual(['2027-01-20 50']);
      expect(said).toHaveBeenCalledExactlyOnceWith(
        'A repeating cost could not be entered',
        new Error('connection lost'),
      );
      await enterDueCosts({ organizationId, client, now: at('2027-01-20') });
      expect((await entered()).slice(4)).toEqual(['2027-01-15 120', '2027-01-20 50']);
    }));

  it('is known by month: what came back, and what is still to come', () =>
    rolledBack(prisma, async (client) => {
      const { organizationId, maple, elm, save } = await start(client);
      await save();
      await save({ propertyId: elm, category: 'INSURANCE', everyMonths: 12, amountCents: 90_000 });
      await save({ category: 'UTILITIES', everyMonths: null });
      const costs = await listRepeating(organizationId, {}, client);
      const known = await returningCosts(organizationId, costs, '2026-12', client);
      const months = (from: number, count: number, cents: number) =>
        Object.fromEntries(
          Array.from({ length: count }, (_, index) => [
            new Date(Date.UTC(2026, from - 1 + index, 1)).toISOString().slice(0, 7),
            cents,
          ]),
        );
      expect(known.get(maple)).toEqual({
        entered: { HOA: months(10, 3, 12_000) },
        due: { HOA: months(13, 11, 12_000) },
      });
      expect(known.get(elm)).toEqual({
        entered: { INSURANCE: { '2026-10': 90_000 } },
        due: { INSURANCE: { '2027-10': 90_000 } },
      });
      // One that has stopped still came back until now.
      await stopRepeating(organizationId, costs.find((c) => c.category === 'HOA')!.id, client, now);
      const rest = await listRepeating(organizationId, {}, client);
      expect((await returningCosts(organizationId, rest, '2026-12', client)).get(maple)).toEqual({
        entered: { HOA: months(10, 3, 12_000) },
        due: {},
      });
      // Older than a year.
      expect((await returningCosts(organizationId, [], '2027-11', client)).get(maple)).toEqual({
        entered: { HOA: { '2026-12': 12_000 } },
        due: {},
      });
    }));

  it('is known by home, where they are told apart', () =>
    rolledBack(prisma, async (client) => {
      const { organizationId, home, maple, save } = await start(client);
      const own = await home();
      await save({ occurredOn: d('2026-12-15') });
      await save({ occurredOn: d('2026-12-20'), unitId: own, amountCents: 700, everyMonths: 12 });
      const costs = await listRepeating(organizationId, {}, client);
      const known = (of?: (where: { propertyId: string; unitId: string | null }) => string) =>
        returningCosts(organizationId, costs, '2026-12', client, of);
      const apart = await known(({ propertyId, unitId }) => unitId ?? propertyId);
      expect([...apart.keys()].sort()).toEqual([maple, own].sort());
      expect(apart.get(own)).toEqual({ entered: { HOA: { '2026-12': 700 } }, due: {} });
      expect(apart.get(maple)!.entered).toEqual({ HOA: { '2026-12': 12_000 } });
      // All of a property has those of its homes as well.
      expect((await known()).get(maple)!.entered).toEqual({ HOA: { '2026-12': 12_700 } });
    }));

  it('is entered once, although several servers look at the same time', async () => {
    const { organizationId, save, entered, running, only, change } = await start(prisma);
    organizations.push(organizationId);
    await save();
    const enter = () => enterDueCosts({ organizationId, client: prisma, now: at('2027-02-20') });
    await Promise.all([enter(), enter(), enter(), enter()]);
    expect((await entered()).slice(3)).toEqual(['2027-01-15 120', '2027-02-15 120']);
    expect(await running()).toEqual(['2027-03-15 120']);
    // Also while somebody changes it.
    const { nextOn } = await only();
    const later = () => enterDueCosts({ organizationId, client: prisma, now: at('2027-03-15') });
    await Promise.all([
      later(),
      change({ nextOn, amountCents: 12_000, description: 'New dues' }, at('2027-03-15')),
      later(),
    ]);
    expect((await entered()).slice(5)).toEqual(['2027-03-15 120']);
    expect(await running()).toEqual(['2027-04-15 120']);
  });
});
