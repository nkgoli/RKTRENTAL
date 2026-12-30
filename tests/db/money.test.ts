import { afterAll, describe, expect, it } from 'vitest';
import type { PrismaClient } from '@prisma/client';
import { connect } from '@/lib/db/connect';
import { saveExpense } from '@/lib/expenses/service';
import type { IncomeCategoryValue } from '@/lib/income/core';
import { saveIncome } from '@/lib/income/service';
import { addMonths } from '@/lib/ledger/core';
import { monthsOf, returnsOf, sumsOf, type Money } from '@/lib/money/books';
import { loadCosts, loadOtherIncome, MOST_ENTRIES } from '@/lib/money/entries';
import { loadMoney } from '@/lib/money/load';
import { loanPayments, listMortgages, loansByMonth, saveMortgage } from '@/lib/mortgages/service';
import { entryProperties } from '@/lib/properties/places';
import { resolvePeriod } from '@/lib/returns/period';
import { loadReturnsOverview } from '@/lib/returns/queries';
import { createLandlord, d } from './landlord';
import { rolledBack } from './rolled-back';

const now = new Date('2026-12-23T18:00:00Z');

/** Run after db:migrate with RUN_DB_INTEGRATION=1 and DATABASE_URL set. */
describe.skipIf(process.env.RUN_DB_INTEGRATION !== '1')('money', () => {
  const prisma = connect();
  afterAll(() => prisma.$disconnect());

  /** Maple Court with two homes, rent, costs and a loan, and a house that was bought last month. */
  async function start(client: PrismaClient) {
    const { organizationId, lease, pay } = await createLandlord(client, now);
    const { id: maple } = await client.property.findFirstOrThrow({ where: { organizationId } });
    await client.property.update({
      where: { id: maple },
      data: {
        createdAt: d('2025-10-10'),
        purchasePrice: '400000',
        downPayment: '100000',
        loanAmount: '300000',
      },
    });
    const elm = await client.property.create({
      data: {
        organizationId,
        name: 'Elm House',
        type: 'SINGLE_UNIT',
        street: '18 Elm St',
        city: 'Austin',
        state: 'TX',
        postalCode: '78701',
        createdAt: d('2026-11-20'),
      },
    });
    const [first, second] = [await lease(), await lease()];
    await pay(first.id, '1850.00', '2025-10-31');
    await pay(first.id, '1850.00', '2026-12-01');
    await pay(second.id, '900.50', '2026-12-31');
    await pay(second.id, '700.00', '2026-12-02', 'PENDING');
    const spend = (
      propertyId: string,
      category: 'TAXES' | 'REPAIRS' | 'IMPROVEMENTS',
      amount: string,
      on: string,
      more: { vendor?: string; description?: string } = {},
    ) =>
      client.expense.create({
        data: { organizationId, propertyId, category, amount, occurredOn: d(on), ...more },
      });
    await spend(maple, 'TAXES', '300.00', '2026-12-31');
    await spend(maple, 'REPAIRS', '120.25', '2026-11-30');
    await spend(maple, 'REPAIRS', '80.00', '2026-12-04', { vendor: 'Keyline Services' });
    await spend(elm.id, 'REPAIRS', '45.00', '2026-12-05', { description: 'Door handle' });
    await spend(elm.id, 'TAXES', '10.00', '2027-02-01');
    const earn = (
      propertyId: string,
      category: IncomeCategoryValue,
      amount: string,
      on: string,
      more: { payer?: string; description?: string } = {},
    ) =>
      client.otherIncome.create({
        data: { organizationId, propertyId, category, amount, receivedOn: d(on), ...more },
      });
    await saveMortgage(
      organizationId,
      null,
      maple,
      {
        monthlyCents: 100_000,
        firstPaymentOn: d('2022-03-24'),
        lastPaymentOn: null,
        lender: 'Lone Oak Bank',
        amountCents: null,
        rate: null,
      },
      client,
    );
    return { organizationId, maple, elm: elm.id, spend, earn };
  }
  const load = (client: PrismaClient, organizationId: string) =>
    loadMoney(organizationId, now, client);

  it('is added up by month for each property', () =>
    rolledBack(prisma, async (client) => {
      const { organizationId, maple, elm } = await start(client);
      const money = await load(client, organizationId);
      expect(money).toMatchObject({ month: '2026-12', first: '2025-10', last: '2027-02' });
      expect(money.books.map(({ id, name, homes }) => [id, name, homes])).toEqual([
        [elm, 'Elm House', 0],
        [maple, 'Maple Court', 2],
      ]);
      expect(money.books[1]).toMatchObject({
        rent: { '2025-10': 185_000, '2026-12': 275_050 },
        otherIncome: {},
        costs: { TAXES: { '2026-12': 30_000 }, REPAIRS: { '2026-11': 12_025, '2026-12': 8_000 } },
        purchase: { purchasePriceCents: 40_000_000, mortgaged: true },
      });
      // The payment of December is due tomorrow.
      expect(Object.keys(money.books[1].loans)).toEqual(
        Array.from({ length: 14 }, (_, n) => addMonths('2025-10', n)),
      );
      expect(money.books[0]).toMatchObject({
        rent: {},
        loans: {},
        purchase: { purchasePriceCents: null, mortgaged: false },
      });
      expect(money.loans).toMatchObject([
        { propertyName: 'Maple Court', lender: 'Lone Oak Bank', monthlyCents: 100_000 },
      ]);
    }));

  it('has what came in besides the rent, by its kind', () =>
    rolledBack(prisma, async (client) => {
      const { organizationId, maple, elm, earn } = await start(client);
      await earn(maple, 'LAUNDRY', '210.50', '2026-12-01');
      await earn(maple, 'LAUNDRY', '39.50', '2026-12-31');
      await earn(maple, 'PARKING', '90.00', '2026-11-30');
      // Before any rent, and after today.
      await earn(elm, 'STORAGE', '40.00', '2025-08-31');
      await earn(elm, 'OTHER', '15.00', '2027-03-01');
      const money = await load(client, organizationId);
      expect(money).toMatchObject({ first: '2025-08', last: '2027-03' });
      expect(money.books.map(({ otherIncome }) => otherIncome)).toEqual([
        { STORAGE: { '2025-08': 4_000 }, OTHER: { '2027-03': 1_500 } },
        { LAUNDRY: { '2026-12': 25_000 }, PARKING: { '2026-11': 9_000 } },
      ]);
      expect(sumsOf(money.books, ['2026-12'])).toMatchObject({ rent: 275_050, other: 25_000 });
    }));

  it('has the sums and the rates of the returns', () =>
    rolledBack(prisma, async (client) => {
      const { organizationId, maple, spend, earn } = await start(client);
      await spend(maple, 'IMPROVEMENTS', '9000.00', '2026-12-10');
      await earn(maple, 'LAUNDRY', '210.50', '2026-12-31');
      await earn(maple, 'PARKING', '90.00', '2026-11-01');
      const money = await load(client, organizationId);
      const same = async (span: string, from: string, to: string) => {
        const period = resolvePeriod('CUSTOM', now, { from, to });
        const { properties, portfolio } = await loadReturnsOverview(
          organizationId,
          period,
          client,
          now,
        );
        for (const { propertyId, metrics } of properties) {
          const { rent, other, costs, loans, left } = sumsOf(
            money.books.filter(({ id }) => id === propertyId),
            monthsOf(span),
          );
          expect([span, rent + other, costs, loans, left]).toEqual([
            span,
            metrics.incomeCents,
            metrics.expensesCents + metrics.improvementsCents,
            metrics.debtServiceCents,
            metrics.cashFlowCents,
          ]);
        }
        return portfolio!.metrics;
      };
      await same('2026-12', '2026-12', '2026-12');
      await same('2026-11', '2026-11', '2026-11');
      await same('2025', '2025-01', '2025-12');
      const { capRate, cashOnCash } = await same('2026', '2026-01', '2026-12');
      expect(capRate).not.toBeNull();
      expect(returnsOf(money.books, '2026-12', money)).toMatchObject({ capRate, cashOnCash });
    }));

  it('knows the costs that repeat, and enters those that are due', () =>
    rolledBack(prisma, async (client) => {
      const { organizationId, maple, elm } = await start(client);
      const add = (propertyId: string, everyMonths: 1 | 12, on: string) =>
        saveExpense(
          organizationId,
          null,
          {
            propertyId,
            unitId: null,
            category: 'HOA',
            amountCents: 12_000,
            occurredOn: d(on),
            everyMonths,
            vendor: 'Maple HOA',
            description: null,
          },
          client,
          d('2026-11-20'),
        );
      await add(maple, 1, '2026-11-15');
      await add(elm, 12, '2026-06-30');
      const money = await load(client, organizationId);
      expect(money.repeating).toEqual([
        {
          id: expect.any(String),
          propertyId: maple,
          propertyName: 'Maple Court',
          unitId: null,
          unitNumber: null,
          category: 'HOA',
          amountCents: 12_000,
          vendor: 'Maple HOA',
          description: null,
          everyMonths: 1,
          startsOn: '2026-11-15',
          nextOn: '2027-01-15',
          endsOn: null,
        },
        expect.objectContaining({ propertyId: elm, everyMonths: 12, nextOn: '2027-06-30' }),
      ]);
      // That of December was due since somebody looked the last time.
      expect(money.books[1].costs.HOA).toEqual({ '2026-11': 12_000, '2026-12': 12_000 });
      const { entries } = await loadCosts(
        organizationId,
        { propertyId: maple, kind: 'HOA', span: '2026-12' },
        client,
      );
      expect(entries).toMatchObject([
        { day: '2026-12-15', repeatingCostId: money.repeating[0].id, receipts: [] },
      ]);
    }));

  it('knows the income that repeats, and enters what is due', () =>
    rolledBack(prisma, async (client) => {
      const { organizationId, maple } = await start(client);
      await saveIncome(
        organizationId,
        null,
        {
          ...{ propertyId: maple, unitId: null, category: 'PARKING', amountCents: 9_000 },
          ...{ receivedOn: d('2026-11-05'), everyMonths: 1 },
          ...{ payer: 'Corner Bakery', description: 'Space 7' },
        },
        client,
        d('2026-11-20'),
      );
      const money = await load(client, organizationId);
      expect(money.repeating).toEqual([]);
      expect(money.repeatingIncome).toEqual([
        {
          id: expect.any(String),
          propertyId: maple,
          propertyName: 'Maple Court',
          unitId: null,
          unitNumber: null,
          category: 'PARKING',
          amountCents: 9_000,
          payer: 'Corner Bakery',
          description: 'Space 7',
          everyMonths: 1,
          startsOn: '2026-11-05',
          nextOn: '2027-01-05',
          endsOn: null,
        },
      ]);
      expect(money.books[1].otherIncome).toEqual({
        PARKING: { '2026-11': 9_000, '2026-12': 9_000 },
      });
      expect(
        await loadOtherIncome(
          organizationId,
          { propertyId: maple, kind: 'PARKING', span: '2026-12' },
          client,
        ),
      ).toEqual({
        entries: [
          {
            id: expect.any(String),
            propertyId: maple,
            propertyName: 'Maple Court',
            unitId: null,
            unitNumber: null,
            category: 'PARKING',
            amountCents: 9_000,
            day: '2026-12-05',
            date: 'Dec 5, 2026',
            upcoming: false,
            payer: 'Corner Bakery',
            description: 'Space 7',
            repeatingIncomeId: money.repeatingIncome[0].id,
          },
        ],
        more: false,
      });
    }));

  it('counts loans by month as the returns count them in a range', () =>
    rolledBack(prisma, async (client) => {
      const { organizationId, maple, elm } = await start(client);
      const add = (propertyId: string, first: string, last: string | null, monthlyCents: number) =>
        saveMortgage(
          organizationId,
          null,
          propertyId,
          {
            monthlyCents,
            firstPaymentOn: d(first),
            lastPaymentOn: last ? d(last) : null,
            lender: null,
            amountCents: null,
            rate: null,
          },
          client,
        );
      await add(maple, '2025-01-31', '2026-02-28', 5_000);
      await add(elm, '2026-12-23', null, 7_000);
      const loans = await loansByMonth(
        organizationId,
        await listMortgages(organizationId, undefined, client),
        now,
        client,
      );
      const inRange = await loanPayments(
        organizationId,
        { start: d('2000-01-01'), end: d('2100-01-01') },
        { now, client },
      );
      expect([...loans.keys()].sort()).toEqual([maple, elm].sort());
      const total = (cents: number[]) => cents.reduce((sum, one) => sum + one, 0);
      for (const [id, paid] of loans)
        expect(total(Object.values(paid))).toBe(total(inRange.get(id)!.payments));
      expect(loans.get(elm)).toEqual({ '2026-12': 7_000 });
      expect(loans.get(maple)).toMatchObject({ '2026-02': 105_000, '2026-03': 100_000 });
      expect(await loansByMonth(organizationId, [], now, client)).toEqual(new Map());
    }));

  it('leaves out what is archived or belongs to somebody else', () =>
    rolledBack(prisma, async (client) => {
      const { organizationId, elm } = await start(client);
      const other = await start(client);
      await client.property.update({ where: { id: elm }, data: { archivedAt: now } });
      const money = await load(client, organizationId);
      expect(money.books.map(({ name }) => name)).toEqual(['Maple Court']);
      expect(money.loans).toHaveLength(1);
      // Its cost ahead does not make the records longer.
      expect(money.last).toBe('2026-12');
      expect((await load(client, other.organizationId)).books).toHaveLength(2);
      const nobody = await createLandlord(client, now);
      await client.property.deleteMany({ where: { organizationId: nobody.organizationId } });
      expect(await load(client, nobody.organizationId)).toEqual({
        month: '2026-12',
        first: '2026-12',
        last: '2026-12',
        books: [],
        places: [],
        repeating: [],
        repeatingIncome: [],
        loans: [],
      } satisfies Money);
    }));

  it('offers the properties and their homes for a cost', () =>
    rolledBack(prisma, async (client) => {
      const { organizationId, maple, elm } = await start(client);
      const unit = (propertyId: string, number: string, over = {}) =>
        client.unit.create({ data: { organizationId, propertyId, number, ...over } });
      await client.unit.deleteMany({
        where: { organizationId, leases: { none: {} } },
      });
      const before = await client.unit.findMany({ where: { propertyId: maple } });
      const [ten, two] = [await unit(maple, '10'), await unit(maple, '2')];
      const town = await unit(maple, 'Townhome 1');
      await unit(maple, '3', { status: 'ARCHIVED' });
      await unit(elm, 'Main', { isImplicit: true });
      const mill = await client.property.create({
        data: {
          ...{ organizationId, name: 'Old Mill', type: 'SINGLE_UNIT', archivedAt: now },
          ...{ street: '3 Mill St', city: 'Austin', state: 'TX', postalCode: '78701' },
        },
      });
      expect((await load(client, organizationId)).places).toEqual([
        { id: elm, name: 'Elm House', homes: [] },
        {
          id: maple,
          name: 'Maple Court',
          homes: [
            { id: two.id, name: 'Unit 2' },
            { id: ten.id, name: 'Unit 10' },
            ...before.map(({ id, number }) => ({ id, name: `Unit ${number}` })),
            { id: town.id, name: 'Townhome 1' },
          ],
        },
      ]);
      // One that is archived is there only where it is asked for.
      const names = async (also?: string) =>
        (await entryProperties(organizationId, { client, also })).map(({ name }) => name);
      expect(await names()).toEqual(['Elm House', 'Maple Court']);
      expect(await names(mill.id)).toEqual(['Elm House', 'Maple Court', 'Old Mill']);
      const other = await start(client);
      expect(await names(other.maple)).toEqual(['Elm House', 'Maple Court']);
    }));

  it('shows the costs behind a sum, the latest first', () =>
    rolledBack(prisma, async (client) => {
      const { organizationId, maple, elm, spend } = await start(client);
      const costs = async (span: string, propertyId?: string) => {
        const { entries, more } = await loadCosts(
          organizationId,
          { propertyId, kind: 'REPAIRS', span },
          client,
        );
        return [
          ...entries.map(({ day, propertyName, vendor, description, amountCents }) =>
            [day, propertyName, vendor, description, amountCents].join(' | '),
          ),
          ...(more ? ['more'] : []),
        ];
      };
      const [december, november] = [
        ['2026-12-05 | Elm House |  | Door handle | 4500'],
        ['2026-11-30 | Maple Court |  |  | 12025'],
      ];
      const lock = '2026-12-04 | Maple Court | Keyline Services |  | 8000';
      expect(await costs('2026-12')).toEqual([...december, lock]);
      expect(await costs('2026-12', maple)).toEqual([lock]);
      expect(await costs('2026')).toEqual([...december, lock, ...november]);
      expect(await costs('2025')).toEqual([]);
      const other = await createLandlord(client, now);
      expect(
        await loadCosts(
          other.organizationId,
          { propertyId: maple, kind: 'REPAIRS', span: '2026' },
          client,
        ),
      ).toEqual({ entries: [], more: false });
      for (let n = 0; n < MOST_ENTRIES; n++) await spend(elm, 'REPAIRS', '1.00', '2026-12-20');
      const many = await costs('2026-12');
      expect(many).toHaveLength(MOST_ENTRIES + 1);
      expect(many.at(-1)).toBe('more');
    }));

  it('shows the other income behind a sum the same way', () =>
    rolledBack(prisma, async (client) => {
      const { organizationId, maple, elm, earn } = await start(client);
      await earn(maple, 'LAUNDRY', '210.50', '2026-12-04', { payer: 'Wash & Go' });
      await earn(elm, 'LAUNDRY', '12.00', '2026-12-05', { description: 'Dryer' });
      await earn(maple, 'LAUNDRY', '9.00', '2026-11-30');
      await earn(maple, 'PARKING', '90.00', '2026-12-05');
      const laundry = async (span: string, propertyId?: string, by = organizationId) => {
        const { entries, more } = await loadOtherIncome(
          by,
          { propertyId, kind: 'LAUNDRY', span },
          client,
        );
        expect(more).toBe(false);
        return entries.map(({ day, propertyName, payer, description, amountCents }) =>
          [day, propertyName, payer, description, amountCents].join(' | '),
        );
      };
      const december = [
        '2026-12-05 | Elm House |  | Dryer | 1200',
        '2026-12-04 | Maple Court | Wash & Go |  | 21050',
      ];
      expect(await laundry('2026-12')).toEqual(december);
      expect(await laundry('2026-12', maple)).toEqual(december.slice(1));
      expect(await laundry('2026')).toEqual([...december, '2026-11-30 | Maple Court |  |  | 900']);
      expect(await laundry('2025')).toEqual([]);
      const other = await createLandlord(client, now);
      expect(await laundry('2026', maple, other.organizationId)).toEqual([]);
    }));
});
