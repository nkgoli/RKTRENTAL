import { afterAll, describe, expect, it } from 'vitest';
import type { PrismaClient } from '@prisma/client';
import { connect } from '@/lib/db/connect';
import { ExpenseError, type ExpenseInput } from '@/lib/expenses/core';
import {
  countExpenses,
  listExpenses,
  removeExpense,
  saveExpense,
  type ExpenseFilter,
} from '@/lib/expenses/service';
import { loadPropertyWorkspaceReturns } from '@/lib/metrics/queries';
import { resolvePeriod } from '@/lib/returns/period';
import { loadEarliestActivity, loadReturnsOverview } from '@/lib/returns/queries';
import { createLandlord, d } from './landlord';
import { rolledBack } from './rolled-back';

const now = new Date('2026-12-23T18:00:00Z');
const year = resolvePeriod('12M', now);
const everything = { skip: 0, take: 100 };

/** Run after db:migrate with RUN_DB_INTEGRATION=1 and DATABASE_URL set. */
describe.skipIf(process.env.RUN_DB_INTEGRATION !== '1')('expenses', () => {
  const prisma = connect();
  afterAll(() => prisma.$disconnect());

  /** Two landlords; the one this is about has two properties and one that is archived. */
  async function start(client: PrismaClient) {
    const landlord = await createLandlord(client, now);
    const { organizationId } = landlord;
    const maple = (await client.property.findFirstOrThrow({ where: { organizationId } })).id;
    const another = async (name: string, archivedAt: Date | null = null, of = organizationId) =>
      (
        await client.property.create({
          data: {
            organizationId: of,
            name,
            archivedAt,
            type: 'SINGLE_UNIT',
            street: '2 Elm St',
            city: 'Austin',
            state: 'TX',
            postalCode: '78701',
          },
        })
      ).id;
    const elm = await another('Elm House');
    const old = await another('Old Mill', d('2026-11-30'));
    const other = await createLandlord(client, now);
    const theirs = await another('Their House', null, other.organizationId);
    const save = (
      over: Partial<ExpenseInput> = {},
      id: string | null = null,
      by = organizationId,
    ) =>
      saveExpense(
        by,
        id,
        {
          propertyId: maple,
          category: 'REPAIRS',
          amountCents: 10_000,
          occurredOn: d('2026-06-15'),
          vendor: null,
          description: null,
          ...over,
        },
        client,
      );
    const list = (over: Partial<ExpenseFilter> = {}, page = everything) =>
      listExpenses(organizationId, { from: year.start, ...over }, page, client);
    const amounts = async (over: Partial<ExpenseFilter> = {}, page = everything) =>
      (await list(over, page)).map(({ amountCents }) => amountCents);
    const count = (over: Partial<ExpenseFilter> = {}) =>
      countExpenses(organizationId, { from: year.start, ...over }, client);
    return { ...landlord, other, maple, elm, old, theirs, save, list, amounts, count };
  }

  it('are listed for a range and a property, the newest first', () =>
    rolledBack(prisma, async (client) => {
      const { maple, elm, theirs, other, save, list, amounts, count } = await start(client);
      await save({ amountCents: 1, occurredOn: d('2025-12-31') });
      await save({ amountCents: 2, occurredOn: d('2026-01-01') });
      await save({ amountCents: 3, occurredOn: d('2026-12-31'), propertyId: elm });
      // Of the same day the one entered last comes first.
      await client.expense.updateMany({ data: { createdAt: d('2026-12-01') } });
      await save({ amountCents: 4, occurredOn: d('2026-12-31') });
      await save({ amountCents: 5, occurredOn: d('2027-01-01') });
      await save({ amountCents: 6, propertyId: theirs }, null, other.organizationId);

      expect(await amounts()).toEqual([5, 4, 3, 2]);
      expect(await amounts({ before: year.end })).toEqual([4, 3, 2]);
      expect(await amounts({ propertyId: elm })).toEqual([3]);
      expect(await amounts({ propertyId: maple, before: year.end })).toEqual([4, 2]);
      // Another organization's are out of reach, whatever the address says.
      expect(await amounts({ propertyId: theirs })).toEqual([]);
      expect(await amounts({}, { skip: 1, take: 2 })).toEqual([4, 3]);
      expect(await count()).toBe(4);
      expect((await list({ propertyId: elm }))[0]).toEqual({
        id: expect.any(String),
        propertyId: elm,
        propertyName: 'Elm House',
        category: 'REPAIRS',
        amountCents: 3,
        occurredOn: d('2026-12-31'),
        vendor: null,
        description: null,
        repeatingCostId: null,
        receipts: [],
      });
    }));

  it('have receipts, which go with them', () =>
    rolledBack(prisma, async (client) => {
      const { organizationId, other, save, list } = await start(client);
      const [roof, taxes] = [await save(), await save({ category: 'TAXES' })];
      const receipt = async (expenseId: string, name: string, at: string) =>
        (
          await client.document.create({
            data: {
              organizationId,
              expenseId,
              kind: 'RECEIPT',
              name,
              storageKey: `org/${name}`,
              sizeBytes: 9,
              mimeType: 'application/pdf',
              createdAt: d(at),
            },
          })
        ).id;
      const second = await receipt(roof, 'second.pdf', '2026-06-17');
      const first = await receipt(roof, 'first.pdf', '2026-06-16');
      const bill = await receipt(taxes, 'bill.pdf', '2026-06-16');
      const receipts = async (id: string) => (await list()).find((row) => row.id === id)?.receipts;
      expect(await receipts(roof)).toEqual([
        { id: first, name: 'first.pdf' },
        { id: second, name: 'second.pdf' },
      ]);

      const gone: string[] = [];
      // One file is lost: the others still go.
      const remove = async (key: string) => {
        gone.push(key);
        if (key.includes('first')) throw new Error('no such file');
      };
      await removeExpense(other.organizationId, roof, client, remove);
      expect(gone).toEqual([]);
      await removeExpense(organizationId, roof, client, remove);
      expect(gone.sort()).toEqual(['org/first.pdf', 'org/second.pdf']);
      expect(await client.document.findMany({ where: { organizationId } })).toMatchObject([
        { id: bill },
      ]);
      expect(await receipts(taxes)).toHaveLength(1);
    }));

  it('are found by what is known about them', () =>
    rolledBack(prisma, async (client) => {
      const { elm, save, amounts, count } = await start(client);
      await save({ amountCents: 125_050, vendor: 'Lone Star Roofing', description: 'New gutters' });
      await save({ amountCents: 20_000, category: 'TAXES', propertyId: elm });
      await save({ amountCents: 30_000, category: 'INSURANCE', description: 'Star policy' });

      expect(await amounts({ category: 'TAXES' })).toEqual([20_000]);
      expect(await amounts({ search: 'ROOFING' })).toEqual([125_050]);
      expect((await amounts({ search: ' star ' })).sort()).toEqual([125_050, 30_000].sort());
      expect(await amounts({ search: 'star gutters' })).toEqual([125_050]);
      expect(await amounts({ search: 'star elm' })).toEqual([]);
      expect(await amounts({ search: 'elm house' })).toEqual([20_000]);
      expect(await amounts({ search: 'property tax' })).toEqual([20_000]);
      for (const search of ['1250.50', '$1,250.50'])
        expect(await amounts({ search })).toEqual([125_050]);
      expect(await amounts({ search: '1250' })).toEqual([]);
      expect(await amounts({ search: 'star', category: 'INSURANCE' })).toEqual([30_000]);
      expect(await count({ search: 'star', category: 'TAXES' })).toBe(0);
    }));

  it('can be put right, moved and removed, and the totals follow', () =>
    rolledBack(prisma, async (client) => {
      const { organizationId, maple, elm, save, list } = await start(client);
      const totals = async () => {
        const overview = await loadReturnsOverview(organizationId, year, client, now);
        const spent = (id: string) =>
          overview.properties.find(({ propertyId }) => propertyId === id)!.metrics.expensesCents;
        return [spent(maple), spent(elm), overview.portfolio!.metrics.expensesCents];
      };
      await save();
      await save({ amountCents: 5_000 });
      expect(await totals()).toEqual([15_000, 0, 15_000]);

      const [wrong] = await list({ search: '100.00' });
      await save(
        {
          category: 'UTILITIES',
          amountCents: 1_010,
          occurredOn: d('2026-07-01'),
          vendor: 'City Water',
          description: 'June',
        },
        wrong.id,
      );
      expect((await list({ category: 'UTILITIES' }))[0]).toEqual({
        ...wrong,
        category: 'UTILITIES',
        amountCents: 1_010,
        occurredOn: d('2026-07-01'),
        vendor: 'City Water',
        description: 'June',
      });
      expect(await totals()).toEqual([6_010, 0, 6_010]);

      await save({ propertyId: elm }, wrong.id);
      expect(await totals()).toEqual([5_000, 10_000, 15_000]);
      // What was taken out of it is gone.
      expect((await list({ propertyId: elm }))[0]).toMatchObject({
        vendor: null,
        description: null,
      });

      await removeExpense(organizationId, wrong.id, client);
      expect(await totals()).toEqual([5_000, 0, 5_000]);
      // Someone else was faster: nothing comes back, and a second removal is fine.
      await expect(save({}, wrong.id)).rejects.toThrow(
        new ExpenseError('This expense was removed.'),
      );
      await removeExpense(organizationId, wrong.id, client);
      expect(await list()).toHaveLength(1);
    }));

  it('belong to one organization', () =>
    rolledBack(prisma, async (client) => {
      const { other, theirs, save, list } = await start(client);
      await expect(save({ propertyId: theirs })).rejects.toThrow(
        new ExpenseError('This property was removed.'),
      );
      await save();
      const [mine] = await list();
      await expect(save({ propertyId: theirs }, mine.id)).rejects.toThrow(ExpenseError);
      await expect(
        save({ propertyId: theirs, amountCents: 1 }, mine.id, other.organizationId),
      ).rejects.toThrow(new ExpenseError('This expense was removed.'));
      await removeExpense(other.organizationId, mine.id, client);
      expect(await list()).toEqual([mine]);
    }));

  it('of an archived property stay with it, and out of the portfolio', () =>
    rolledBack(prisma, async (client) => {
      const { organizationId, maple, old, save, list, amounts, pay, lease } = await start(client);
      await save({ amountCents: 7_000, occurredOn: d('2026-03-10') });
      await save({ amountCents: 900, propertyId: old, occurredOn: d('2023-03-10') });
      await save({ amountCents: 500, propertyId: old, category: 'TAXES' });
      const unit = await client.unit.create({
        data: { organizationId, propertyId: old, number: '1' },
      });
      await pay((await lease({ unitId: unit.id })).id, '1850.00', '2026-02-01');
      await pay((await lease()).id, '1200.00', '2026-04-01');

      expect(await amounts()).toEqual([7_000]);
      expect(await amounts({ propertyId: old })).toEqual([500]);
      // It can still be put right.
      const [last] = await list({ propertyId: old });
      await save({ propertyId: old, amountCents: 550, category: 'TAXES' }, last.id);

      // Every figure of the portfolio leaves it out alike.
      const overview = await loadReturnsOverview(organizationId, year, client, now);
      const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);
      expect(overview.portfolio!.metrics).toMatchObject({
        incomeCents: 120_000,
        expensesCents: 7_000,
      });
      expect(sum(overview.monthly.map(({ incomeCents }) => incomeCents))).toBe(120_000);
      expect(sum(overview.monthly.map(({ expensesCents }) => expensesCents))).toBe(7_000);
      expect(sum(overview.yearly.map(({ incomeCents }) => incomeCents))).toBe(120_000);
      expect(overview.expenseBreakdown).toEqual([
        { category: 'REPAIRS', label: 'Repairs', amountCents: 7_000 },
      ]);
      const first = (propertyId?: string) =>
        loadEarliestActivity(organizationId, propertyId, client);
      expect(await first()).toEqual(d('2026-03-01'));
      expect(await first(maple)).toEqual(d('2026-03-01'));
      expect(await first(old)).toEqual(d('2023-03-01'));

      // Its own page goes on as before.
      const own = await loadPropertyWorkspaceReturns(organizationId, old, year, client, now);
      expect(own!.property.metrics).toMatchObject({ incomeCents: 185_000, expensesCents: 550 });
    }));

  it('add up to the totals above them', () =>
    rolledBack(prisma, async (client) => {
      const { organizationId, maple, elm, old, save, list } = await start(client);
      for (const [index, propertyId] of [maple, elm, old, maple, elm].entries())
        for (const [category, day] of [
          ['TAXES', '2026-01-01'],
          ['REPAIRS', '2026-12-31'],
          ['OTHER', '2025-12-31'],
          ['UTILITIES', '2027-01-01'],
        ] as const)
          await save({
            propertyId,
            category,
            amountCents: 10_001 + index * 37,
            occurredOn: d(day),
          });
      const overview = await loadReturnsOverview(organizationId, year, client, now);
      const rows = await list({ before: year.end });
      const total = (category?: string) =>
        rows
          .filter((row) => !category || row.category === category)
          .reduce((sum, { amountCents }) => sum + amountCents, 0);
      expect(overview.portfolio!.metrics.expensesCents).toBe(total());
      expect(
        Object.fromEntries(
          overview.expenseBreakdown.map(({ category, amountCents }) => [category, amountCents]),
        ),
      ).toEqual({ TAXES: total('TAXES'), REPAIRS: total('REPAIRS') });
      const own = await loadPropertyWorkspaceReturns(organizationId, elm, year, client, now);
      const mine = rows.filter(({ propertyId }) => propertyId === elm);
      expect(own!.property.metrics.expensesCents).toBe(
        mine.reduce((sum, { amountCents }) => sum + amountCents, 0),
      );
    }));
});
