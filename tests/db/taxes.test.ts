import { afterAll, describe, expect, it } from 'vitest';
import type { PrismaClient, ExpenseCategory } from '@prisma/client';
import { connect } from '@/lib/db/connect';
import { sheetsOf, type Taxes } from '@/lib/taxes/core';
import { taxFiles } from '@/lib/taxes/download';
import { saveBuilding, saveInterest } from '@/lib/taxes/entries';
import { TaxError } from '@/lib/taxes/input';
import { loadTaxes } from '@/lib/taxes/load';
import type { IncomeCategoryValue } from '@/lib/income/core';
import { createLandlord, d } from './landlord';
import { rolledBack } from './rolled-back';

const now = new Date('2026-12-23T18:00:00Z');

/** Run after db:migrate with RUN_DB_INTEGRATION=1 and DATABASE_URL set. */
describe.skipIf(process.env.RUN_DB_INTEGRATION !== '1')('a year for the tax return', () => {
  const prisma = connect();
  afterAll(() => prisma.$disconnect());

  /** Maple Court, a mill that was sold in March 2026, and another landlord with the same. */
  async function start(client: PrismaClient) {
    const landlord = await createLandlord(client, now);
    const { organizationId } = landlord;
    const maple = (await client.property.findFirstOrThrow({ where: { organizationId } })).id;
    const { id: mill } = await client.property.create({
      data: {
        organizationId,
        name: 'Old Mill',
        archivedAt: new Date('2026-03-04T15:00:00Z'),
        type: 'SINGLE_UNIT',
        street: '2 Mill Rd',
        city: 'Austin',
        state: 'TX',
        postalCode: '78701',
      },
    });
    const spend = async (
      propertyId: string,
      category: ExpenseCategory,
      amount: string,
      on: string,
      about: { vendor?: string; description?: string } = {},
    ) =>
      (
        await client.expense.create({
          data: { organizationId, propertyId, category, amount, occurredOn: d(on), ...about },
        })
      ).id;
    const earn = (
      propertyId: string,
      category: IncomeCategoryValue,
      amount: string,
      on: string,
      about: { unitId?: string; payer?: string; description?: string } = {},
    ) =>
      client.otherIncome.create({
        data: { organizationId, propertyId, category, amount, receivedOn: d(on), ...about },
      });
    const borrow = async (over: object = {}) =>
      (
        await client.mortgage.create({
          data: {
            ...{ organizationId, propertyId: maple, lender: 'Lone Oak Bank' },
            ...{ monthlyPayment: '1199.10', firstPaymentOn: d('2024-02-01') },
            ...over,
          },
        })
      ).id;
    const load = () => loadTaxes(organizationId, now, client);
    return { ...landlord, maple, mill, spend, earn, borrow, load };
  }
  const known = ({ books }: Taxes, id: string) => books.find((book) => book.id === id)!;

  it('has what came in and went out, also of a home that is archived by now', () =>
    rolledBack(prisma, async (client) => {
      const { lease, pay, maple, mill, spend, load } = await start(client);
      const { id } = await lease();
      await pay(id, '1850.00', '2025-12-31');
      await pay(id, '1850.00', '2026-01-01');
      await pay(id, '900.00', '2026-02-01', 'PENDING');
      await spend(maple, 'REPAIRS', '120.50', '2025-12-31');
      await spend(maple, 'REPAIRS', '80.00', '2026-12-31');
      await spend(maple, 'OTHER', '40.00', '2026-02-01', { description: 'Pest control' });
      await spend(maple, 'OTHER', '45.00', '2026-05-01', { description: 'Pest control' });
      await spend(maple, 'OTHER', '95.00', '2026-05-02', { vendor: 'City of Austin' });
      await spend(maple, 'OTHER', '5.00', '2026-05-03');
      await spend(maple, 'IMPROVEMENTS', '900.00', '2021-05-03');
      await spend(mill, 'TAXES', '300.00', '2024-06-30');
      const taxes = await load();
      expect([taxes.today, taxes.first]).toEqual(['2026-12-23', '2024']);
      expect(taxes.books.map(({ name, archivedOn }) => [name, archivedOn])).toEqual([
        ['Maple Court', null],
        ['Old Mill', '2026-03-04'],
      ]);
      expect(known(taxes, maple)).toEqual({
        id: maple,
        name: 'Maple Court',
        address: '1 Maple St, Austin TX 78701',
        archivedOn: null,
        rent: { 2025: 185_000, 2026: 185_000 },
        otherIncome: {},
        costs: {
          2021: { IMPROVEMENTS: 90_000 },
          2025: { REPAIRS: 12_050 },
          2026: { REPAIRS: 8_000, OTHER: 18_500 },
        },
        other: {
          2026: [
            { name: 'City of Austin', cents: 9_500 },
            { name: 'Other', cents: 500 },
            { name: 'Pest control', cents: 8_500 },
          ],
        },
        improvements: { '2021-05': 90_000 },
        loans: [],
        buildingCents: null,
        rentedSince: null,
      });
      expect(known(taxes, mill).costs).toEqual({ 2024: { TAXES: 30_000 } });
    }));

  it('has what came in besides the rent, by what it was for', () =>
    rolledBack(prisma, async (client) => {
      const { maple, mill, earn, load } = await start(client);
      await earn(maple, 'LAUNDRY', '240.50', '2025-12-31');
      await earn(maple, 'LAUNDRY', '200.00', '2026-01-01');
      await earn(maple, 'LAUNDRY', '210.00', '2026-12-31', { payer: 'Coins' });
      await earn(maple, 'VENDING', '35.00', '2026-02-01');
      const payer = 'Riverside Films';
      await earn(maple, 'OTHER', '500.00', '2026-03-01', { description: 'Film crew', payer });
      await earn(maple, 'OTHER', '20.00', '2026-04-01', { payer });
      await earn(maple, 'OTHER', '5.00', '2026-05-01');
      // Of the mill there is nothing else, and it is the first of all.
      await earn(mill, 'STORAGE', '70.00', '2023-06-30');
      // Somebody else's doesn't make the years begin earlier.
      const theirs = await createLandlord(client, now);
      const { id: house } = await client.property.findFirstOrThrow({
        where: { organizationId: theirs.organizationId },
      });
      await client.otherIncome.create({
        data: {
          ...{ organizationId: theirs.organizationId, propertyId: house, category: 'LAUNDRY' },
          ...{ amount: '10.00', receivedOn: d('2019-06-30') },
        },
      });
      const taxes = await load();
      expect(taxes.first).toBe('2023');
      const { otherIncome } = known(taxes, maple);
      expect(otherIncome[2025]).toEqual([{ name: 'Laundry', cents: 24_050 }]);
      expect(otherIncome[2026]).toHaveLength(5);
      expect(otherIncome[2026]).toEqual(
        expect.arrayContaining([
          { name: 'Laundry', cents: 41_000 },
          { name: 'Vending machines', cents: 3_500 },
          { name: 'Film crew', cents: 50_000 },
          { name: 'Riverside Films', cents: 2_000 },
          { name: 'Other', cents: 500 },
        ]),
      );
      expect(known(taxes, mill).otherIncome).toEqual({
        2023: [{ name: 'Storage', cents: 7_000 }],
      });
      const sheets = sheetsOf(taxes, '2023');
      expect(sheets.map(({ book, sheet }) => [book.id, sheet.received.cents])).toEqual([
        [mill, 7_000],
      ]);
    }));

  it('leaves out a deposit that is held for the tenant', () =>
    rolledBack(prisma, async (client) => {
      const { organizationId, lease, pay, maple, load } = await start(client);
      const { id } = await lease({ deposit: '1000.00' });
      await client.charge.create({
        data: {
          ...{ organizationId, leaseId: id, kind: 'DEPOSIT', amount: '1000.00' },
          ...{ dueDate: d('2026-01-01'), description: 'Security deposit' },
        },
      });
      await pay(id, '1000.00', '2026-01-02');
      expect(known(await load(), maple).rent).toEqual({});
    }));

  it('enters whatever is due by now first', () =>
    rolledBack(prisma, async (client) => {
      const { organizationId, maple, load } = await start(client);
      await client.repeatingCost.create({
        data: {
          ...{ organizationId, propertyId: maple, category: 'HOA', amount: '60.00' },
          ...{ everyMonths: 1, startsOn: d('2026-11-23'), nextOn: d('2026-11-23') },
        },
      });
      await client.repeatingIncome.create({
        data: {
          ...{ organizationId, propertyId: maple, category: 'PARKING', amount: '80.00' },
          ...{ everyMonths: 1, startsOn: d('2026-11-23'), nextOn: d('2026-11-23') },
        },
      });
      expect(known(await load(), maple)).toMatchObject({
        costs: { 2026: { HOA: 12_000 } },
        otherIncome: { 2026: [{ name: 'Parking', cents: 16_000 }] },
      });
    }));

  it('keeps what the lender reports by loan and year, until it is taken back', () =>
    rolledBack(prisma, async (client) => {
      const { organizationId, maple, borrow, load } = await start(client);
      const loan = await borrow({ loanAmount: '200000', interestRate: '6' });
      const second = await borrow({ firstPaymentOn: null, lender: null });
      const save = (cents: number | null, year = 2025, id = loan, by = organizationId) =>
        saveInterest(by, { year, loans: [{ id, cents }] }, client);
      const loans = async () => known(await load(), maple).loans;
      expect(await loans()).toEqual([
        {
          ...{ id: loan, lender: 'Lone Oak Bank', monthlyCents: 119_910 },
          ...{ firstPaymentOn: '2024-02-01', lastPaymentOn: null },
          ...{ amountCents: 20_000_000, rate: 6, interest: {} },
        },
        expect.objectContaining({ id: second, amountCents: null, rate: null }),
      ]);
      await save(1_180_055);
      await save(0, 2026);
      await save(1_180_044);
      expect((await loans()).map(({ interest }) => interest)).toEqual([
        { 2025: 1_180_044, 2026: 0 },
        {},
      ]);
      await save(null);
      expect((await loans())[0].interest).toEqual({ 2026: 0 });

      // One of them is somebody else's: then none is saved.
      const other = await start(client);
      const theirs = await other.borrow();
      await expect(save(5, 2025, theirs)).rejects.toThrow(TaxError);
      await expect(save(5, 2025, loan, other.organizationId)).rejects.toThrow(TaxError);
      expect(await client.loanInterest.count({ where: { mortgageId: theirs } })).toBe(0);
      expect((await loans())[0].interest).toEqual({ 2026: 0 });
      // It goes with the loan.
      await client.mortgage.delete({ where: { id: loan } });
      expect(await client.loanInterest.count({ where: { mortgageId: loan } })).toBe(0);
    }));

  it('keeps what a home is written off from', () =>
    rolledBack(prisma, async (client) => {
      const { organizationId, maple, mill, load } = await start(client);
      const input = {
        ...{ buildingCents: 33_000_000, rentedSince: d('2020-01-10'), rentedUntil: null },
      };
      await saveBuilding(organizationId, maple, input, client);
      await saveBuilding(organizationId, mill, input, client);
      const depreciation = async (year: string) =>
        sheetsOf(await load(), year).map(({ sheet }) => sheet.total.cents);
      expect(await depreciation('2026')).toEqual([1_200_000, 250_000]);
      const nothing = { buildingCents: null, rentedSince: null, rentedUntil: null };
      await saveBuilding(organizationId, maple, nothing, client);
      expect(known(await load(), maple)).toMatchObject({ buildingCents: null, rentedSince: null });

      // The mill was given up before it was archived, so it is written off until then.
      expect(known(await load(), mill).archivedOn).toBe('2026-03-04');
      const sold = { rentedUntil: d('2026-01-20') };
      await saveBuilding(organizationId, mill, { ...input, ...sold }, client);
      expect(known(await load(), mill)).toMatchObject({
        ...{ archivedOn: '2026-01-20', buildingCents: 33_000_000 },
      });
      expect(await depreciation('2026')).toEqual([0, 50_000]);
      // It stays the same where nobody was asked, and one that is up for rent has no such day.
      await saveBuilding(organizationId, mill, input, client);
      expect(known(await load(), mill).archivedOn).toBe('2026-01-20');
      await saveBuilding(organizationId, maple, { ...input, ...sold }, client);
      expect(known(await load(), maple)).toMatchObject({
        ...{ archivedOn: null, buildingCents: 33_000_000 },
      });

      const other = await start(client);
      for (const theirs of [other.maple, other.mill])
        await expect(
          saveBuilding(organizationId, theirs, { ...input, ...sold }, client),
        ).rejects.toThrow(TaxError);
      expect(known(await other.load(), other.maple).buildingCents).toBeNull();
      expect(known(await other.load(), other.mill).archivedOn).toBe('2026-03-04');
    }));

  it('goes out as one download, with every receipt that can be found', () =>
    rolledBack(prisma, async (client) => {
      const { organizationId, maple, mill, spend, earn, load } = await start(client);
      const stored = new Map<string, string>();
      const receipt = async (expenseId: string, name: string, text: string | null) => {
        const storageKey = `${expenseId}/${stored.size}/${name}`;
        stored.set(storageKey, text ?? 'gone');
        if (text === null) stored.delete(storageKey);
        await client.document.create({
          data: {
            ...{ organizationId, expenseId, kind: 'RECEIPT', name, storageKey },
            ...{ sizeBytes: text?.length ?? 9, mimeType: 'application/pdf' },
            createdAt: new Date(now.getTime() + stored.size * 1000),
          },
        });
      };
      const roof = await spend(maple, 'IMPROVEMENTS', '900.00', '2025-05-03');
      await receipt(roof, 'Bill: 1/2.PDF', 'first half');
      await receipt(roof, 'bill  1 2.pdf', 'second half');
      await receipt(roof, 'lost.pdf', null);
      await receipt(await spend(mill, 'TAXES', '300.00', '2025-01-02'), 'tax', 'paid');
      await receipt(await spend(maple, 'TAXES', '9.00', '2024-12-31'), 'before.pdf', 'no');
      const other = await start(client);
      await other.spend(other.maple, 'TAXES', '77.00', '2025-01-02', { vendor: 'Not mine' });

      const read = async (key: string) => {
        const text = stored.get(key);
        return text === undefined ? null : { body: Buffer.from(text) };
      };
      const taxes = await load();
      const files = async (its: { room?: number; read?: typeof read } = {}) => {
        const all: [string, string][] = [];
        const given = { client, read, ...its };
        for await (const { name, bytes } of taxFiles(organizationId, taxes, '2025', given))
          all.push([name, Buffer.from(bytes).toString()]);
        return all;
      };
      const all = await files();
      expect(all.slice(0, 3)).toEqual([
        ['Receipts/2025-01-02 Property taxes Old Mill tax', 'paid'],
        ['Receipts/2025-05-03 Improvements Maple Court Bill 1 2.PDF', 'first half'],
        ['Receipts/2025-05-03 Improvements Maple Court bill 1 2 (2).pdf', 'second half'],
      ]);
      expect(all.slice(3).map(([name]) => name)).toEqual(['Summary.csv', 'Costs.csv']);
      const [summary, costs] = all.slice(3).map(([, text]) => text);
      expect(summary).toContain('1 receipt is missing');
      expect(costs.split('\r\n').slice(1)).toEqual([
        '2025-01-02,Old Mill,,Property taxes,16,300.00,,,2025-01-02 Property taxes Old Mill tax',
        '2025-05-03,Maple Court,,Improvements,18,900.00,,,2025-05-03 Improvements Maple Court Bill 1 2.PDF; 2025-05-03 Improvements Maple Court bill 1 2 (2).pdf; lost.pdf (missing)',
        '',
      ]);

      // Nor does it stop when the storage has trouble with one of them.
      const trouble = await files({
        read: async (key) => (await read(key)) ?? Promise.reject(new Error('No connection')),
      });
      expect(trouble).toEqual(all);

      // What would make it too large stays out, and it says so.
      const small = await files({ room: 14 });
      expect(small.map(([name]) => name)).toEqual([
        all[0][0],
        all[1][0],
        ...['Summary.csv', 'Costs.csv'],
      ]);
      expect(small[2][1]).toContain('2 receipts are missing, see Costs.csv');

      // A cost of one home says so, and the sums are those of the property as before.
      const home = await client.unit.create({
        data: { organizationId, propertyId: maple, number: '4B' },
      });
      await client.expense.update({ where: { id: roof }, data: { unitId: home.id } });
      const named = await files();
      expect(named.slice(1, 3).map(([name]) => name)).toEqual([
        'Receipts/2025-05-03 Improvements Maple Court 4B Bill 1 2.PDF',
        'Receipts/2025-05-03 Improvements Maple Court 4B bill 1 2 (2).pdf',
      ]);
      expect(named[4][1]).toContain('\r\n2025-05-03,Maple Court,4B,Improvements,18,900.00,');
      expect(named[3]).toEqual(all[3]);

      // What else came in is a list of its own, where there is any.
      await earn(maple, 'PARKING', '120.00', '2025-12-31', { unitId: home.id, payer: 'Bakery' });
      await earn(mill, 'LAUNDRY', '40.50', '2025-01-01', { description: 'Coins' });
      await earn(maple, 'LAUNDRY', '1.00', '2026-01-01');
      await other.earn(other.maple, 'LAUNDRY', '77.00', '2025-01-02');
      const more = await files();
      expect(more.slice(3).map(([name]) => name)).toEqual([
        ...['Summary.csv', 'Costs.csv', 'Other income.csv'],
      ]);
      expect(more[5][1].split('\r\n').slice(1)).toEqual([
        '2025-01-01,Old Mill,,Laundry,40.50,,Coins',
        '2025-12-31,Maple Court,4B,Parking,120.00,Bakery,',
        '',
      ]);
    }));
});
