import { afterAll, describe, expect, it } from 'vitest';
import type { PrismaClient } from '@prisma/client';
import { connect } from '@/lib/db/connect';
import { listRepeating, stopRepeating } from '@/lib/expenses/repeats';
import { saveExpense } from '@/lib/expenses/service';
import type { IncomeInput } from '@/lib/income/core';
import { listRepeatingIncome, stopRepeatingIncome } from '@/lib/income/repeats';
import { saveIncome } from '@/lib/income/service';
import { depositsIn } from '@/lib/ledger/deposits';
import { loadPropertyWorkspaceReturns } from '@/lib/metrics/queries';
import { returnsOf } from '@/lib/money/books';
import { loadMoney } from '@/lib/money/load';
import { saveMortgage } from '@/lib/mortgages/service';
import { actualReturnsService } from '@/lib/returns/actual-service';
import { resolvePeriod, type ResolvedPeriod } from '@/lib/returns/period';
import { firstRecords, loadReturnsOverview } from '@/lib/returns/queries';
import { createLandlord, d } from './landlord';
import { rolledBack } from './rolled-back';

const now = new Date('2026-12-23T18:00:00Z');

/** Run after db:migrate with RUN_DB_INTEGRATION=1 and DATABASE_URL set. */
describe.skipIf(process.env.RUN_DB_INTEGRATION !== '1')(
  'the yearly return of a new property',
  () => {
    const prisma = connect();
    afterAll(() => prisma.$disconnect());

    /** A house bought in August for $240,000, with $60,000 of their own and a loan of $1,000 a month. */
    async function buy(client: PrismaClient) {
      const books = await createLandlord(client, now);
      const { organizationId } = books;
      const { id: propertyId } = await client.property.findFirstOrThrow({
        where: { organizationId },
      });
      await client.property.update({
        where: { id: propertyId },
        data: {
          createdAt: d('2026-08-03'),
          purchasePrice: '240000',
          downPayment: '60000',
          loanAmount: '180000',
        },
      });
      await saveMortgage(
        organizationId,
        null,
        propertyId,
        {
          monthlyCents: 100_000,
          firstPaymentOn: d('2026-08-05'),
          lastPaymentOn: null,
          lender: null,
          amountCents: null,
          rate: null,
        },
        client,
      );
      const spend = (
        amount: string,
        on: string,
        category: 'REPAIRS' | 'TAXES' | 'IMPROVEMENTS' = 'REPAIRS',
      ) =>
        client.expense.create({
          data: { organizationId, propertyId, category, amount, occurredOn: d(on) },
        });
      const earn = (amountCents: number, on: string, over: Partial<IncomeInput> = {}) =>
        saveIncome(
          organizationId,
          null,
          {
            ...{ propertyId, unitId: null, category: 'PARKING', payer: null, description: null },
            ...{ amountCents, receivedOn: d(on), ...over },
          },
          client,
          now,
        );
      return { ...books, propertyId, unitId: await books.home(), spend, earn };
    }

    /** The deposit came in September, the rent of $2,000 since October, and there was one repair. */
    async function start(client: PrismaClient) {
      const books = await buy(client);
      const { organizationId, unitId, lease, pay, spend } = books;
      const { id: leaseId } = await lease({
        unitId,
        startDate: d('2026-10-01'),
        endDate: d('2027-09-30'),
        monthlyRent: '2000.00',
      });
      const owe = (kind: 'RENT' | 'DEPOSIT', on: string) =>
        client.charge.create({
          data: { organizationId, leaseId, kind, amount: '2000.00', dueDate: d(on) },
        });
      await owe('DEPOSIT', '2026-09-20');
      await pay(leaseId, '2000.00', '2026-09-20');
      for (const month of ['2026-10', '2026-11', '2026-12']) {
        await owe('RENT', `${month}-01`);
        await pay(leaseId, '2000.00', `${month}-02`);
      }
      await spend('300.00', '2026-11-10');
      return books;
    }

    type Books = Awaited<ReturnType<typeof buy>>;
    /** The same period on Returns, the property's own tab and that of its home. */
    async function shown(client: PrismaClient, books: Books, period: ResolvedPeriod) {
      const { organizationId, propertyId, unitId } = books;
      const { properties, portfolio } = await loadReturnsOverview(
        organizationId,
        period,
        client,
        now,
      );
      const own = await loadPropertyWorkspaceReturns(
        organizationId,
        propertyId,
        period,
        client,
        now,
      );
      return [
        properties[0]!.metrics,
        portfolio!.metrics,
        own!.property.metrics,
        own!.units.find((home) => home.unitId === unitId)!.metrics,
      ];
    }
    /** What the ROI analysis says, which only knows what is recorded. */
    async function strict(
      client: PrismaClient,
      { organizationId, propertyId }: Books,
      period: ResolvedPeriod,
    ) {
      const last = new Date(period.end.getTime() - 1).toISOString().slice(0, 10);
      const result = await actualReturnsService(
        { organizationId, role: 'MANAGER' },
        client,
        () => now,
      ).load({ propertyId, from: period.start.toISOString().slice(0, 10), to: last });
      if (!result.ok) throw new Error(result.code);
      return result.data;
    }
    /** The last twelve months everywhere, with Money. */
    async function today(client: PrismaClient, books: Books) {
      const money = await loadMoney(books.organizationId, now, client);
      const all = await shown(client, books, resolvePeriod('12M', now));
      return [...all, returnsOf(money.books, '2026-12', money)];
    }

    it('is estimated for twelve months, and the same on every page', () =>
      rolledBack(prisma, async (client) => {
        const books = await start(client);
        // The rent of $2,000 from October to September, less the repair, and twelve loan payments.
        const rates = {
          rateMonths: 12,
          estimated: 'all',
          capRate: expect.closeTo((2_400_000 - 30_000) / 24_000_000, 8),
          cashOnCash: expect.closeTo((2_400_000 - 30_000 - 1_200_000) / 6_000_000, 8),
        };
        const ranges = [
          resolvePeriod('12M', now),
          resolvePeriod('YTD', now),
          resolvePeriod('5Y', now),
          resolvePeriod('CUSTOM', now, { from: '2026-08', to: '2026-12' }),
          resolvePeriod('CUSTOM', now, { from: '2026-10', to: '2026-12' }),
        ];
        for (const range of ranges) {
          const { actual, estimates } = await strict(client, books, range);
          for (const metrics of await shown(client, books, range)) {
            expect(metrics, range.label).toMatchObject(rates);
            // The amounts are those of the range. The loan was paid in August and September too.
            expect(metrics).toMatchObject({ incomeCents: 600_000, expensesCents: 30_000 });
            expect(metrics.cashFlowCents).toBe(range === ranges[4] ? 270_000 : 70_000);
            expect(metrics.cashFlowCents).toBe(actual.cashFlow.value);
          }
          // $5,700 in three months, four times.
          expect(estimates.annualizedCapRate.value).toBeCloseTo(2_280_000 / 24_000_000, 8);
        }
        const money = await loadMoney(books.organizationId, now, client);
        for (const span of ['2026-12', '2026'])
          expect(returnsOf(money.books, span, money)).toMatchObject(rates);
      }));

    it('is what was recorded for months that are over, or for some of them', () =>
      rolledBack(prisma, async (client) => {
        const books = await start(client);
        const range = (from: string, to: string) =>
          shown(client, books, resolvePeriod('CUSTOM', now, { from, to }));
        for (const metrics of await range('2026-08', '2026-11'))
          expect(metrics).toMatchObject({
            rateMonths: 2,
            estimated: 'none',
            capRate: expect.closeTo((370_000 * 6) / 24_000_000, 8),
            cashOnCash: expect.closeTo((170_000 * 6) / 6_000_000, 8),
          });
        for (const metrics of await range('2026-12', '2026-12'))
          expect(metrics).toMatchObject({
            rateMonths: 1,
            estimated: 'none',
            capRate: expect.closeTo((200_000 * 12) / 24_000_000, 8),
          });
        // Before the first rent there is no return, although the loan was paid.
        for (const metrics of await range('2026-08', '2026-09'))
          expect(metrics).toMatchObject({
            capRate: null,
            cashOnCash: null,
            roi: null,
            cashFlowCents: -200_000,
          });
        const money = await loadMoney(books.organizationId, now, client);
        expect(returnsOf(money.books, '2026-09', money)).toMatchObject({ capRate: null });
        expect(returnsOf(money.books, '2026-11', money)).toMatchObject({
          rateMonths: 2,
          estimated: 'none',
        });
      }));

    it('knows bills that are entered for later, and what a year was said to cost', () =>
      rolledBack(prisma, async (client) => {
        const books = await start(client);
        const { propertyId, spend } = books;
        const says = async (yearlyCostsCents: number) => {
          for (const metrics of await today(client, books))
            expect(metrics).toMatchObject({
              expensesCents: 30_000,
              estimated: 'all',
              capRate: expect.closeTo((2_400_000 - yearlyCostsCents) / 24_000_000, 8),
            });
        };
        await spend('1200.00', '2027-03-10', 'TAXES');
        await says(150_000);
        // That one belongs to the year after.
        await spend('1250.00', '2027-10-10', 'TAXES');
        await says(150_000);
        await client.property.update({
          where: { id: propertyId },
          data: {
            roiInputs: {
              version: 1,
              input: { expenses: { propertyTax: 4800, insurance: 900 } },
              options: {},
            },
          },
        });
        await says(30_000 + 480_000 + 90_000);
      }));

    it('knows when the costs that repeat are due', () =>
      rolledBack(prisma, async (client) => {
        const books = await start(client);
        const { organizationId, propertyId } = books;
        const repeat = (
          category: 'HOA' | 'INSURANCE' | 'REPAIRS',
          amountCents: number,
          everyMonths: 1 | 3 | 6 | 12,
          on: string,
        ) => {
          const about = { unitId: null, vendor: null, description: null };
          const input = { propertyId, category, amountCents, everyMonths, occurredOn: d(on) };
          return saveExpense(organizationId, null, { ...input, ...about }, client, now);
        };
        const says = async (yearlyCostsCents: number, spentCents: number) => {
          for (const metrics of await today(client, books))
            expect(metrics).toMatchObject({
              expensesCents: spentCents,
              estimated: 'all',
              capRate: expect.closeTo((2_400_000 - yearlyCostsCents) / 24_000_000, 8),
            });
        };
        // $100 a month from October to September: three are entered, nine are still to come.
        await repeat('HOA', 10_000, 1, '2026-10-05');
        await says(30_000 + 120_000, 30_000 + 30_000);
        // Once in the year, and its next time is after it.
        await repeat('INSURANCE', 90_000, 12, '2026-11-01');
        await says(30_000 + 120_000 + 90_000, 30_000 + 30_000 + 90_000);
        // In November, in May, and next November.
        await repeat('REPAIRS', 8_000, 6, '2026-11-20');
        await says(30_000 + 120_000 + 90_000 + 16_000, 30_000 + 30_000 + 90_000 + 8_000);
        // No more dues from now on.
        const [dues] = await listRepeating(organizationId, { propertyId }, client);
        expect(dues).toMatchObject({ category: 'HOA', nextOn: d('2027-01-05') });
        await stopRepeating(organizationId, dues!.id, client, now);
        await says(30_000 + 30_000 + 90_000 + 16_000, 30_000 + 30_000 + 90_000 + 8_000);
      }));

    it('knows what else comes in, once or time and again', () =>
      rolledBack(prisma, async (client) => {
        const books = await start(client);
        const { organizationId, propertyId, earn } = books;
        const says = async (yearlyIncomeCents: number, receivedCents: number) => {
          for (const metrics of await today(client, books))
            expect(metrics).toMatchObject({
              incomeCents: 600_000 + receivedCents,
              estimated: 'all',
              capRate: expect.closeTo((2_370_000 + yearlyIncomeCents) / 24_000_000, 8),
            });
          const range = resolvePeriod('CUSTOM', now, { from: '2026-08', to: '2026-12' });
          const { actual } = await strict(client, books, range);
          for (const metrics of await shown(client, books, range)) {
            expect(metrics.cashFlowCents).toBe(actual.cashFlow.value);
            expect(metrics.noiCents).toBe(actual.noi.value);
          }
        };
        // Nobody knows whether a fee comes once more.
        await earn(4_500, '2026-11-20', { category: 'FEES' });
        await says(4_500, 4_500);
        // $100 a month from October to September: three are entered, nine are still to come.
        await earn(10_000, '2026-10-05', { everyMonths: 1 });
        await says(4_500 + 120_000, 4_500 + 30_000);
        // Dated ahead, and in the year that began with the first rent.
        await earn(7_000, '2027-04-01', { category: 'STORAGE' });
        await earn(9_900, '2027-10-01', { category: 'STORAGE' });
        await says(4_500 + 120_000 + 7_000, 4_500 + 30_000);
        // The bakery gives the space back.
        const [space] = await listRepeatingIncome(organizationId, { propertyId }, client);
        expect(space).toMatchObject({ category: 'PARKING', nextOn: d('2027-01-05') });
        await stopRepeatingIncome(organizationId, space!.id, client, now);
        await says(4_500 + 30_000 + 7_000, 4_500 + 30_000);
        // More was said to come in when the property was entered.
        await client.property.update({
          where: { id: propertyId },
          data: {
            roiInputs: { version: 1, input: { income: { otherMonthlyIncome: 50 } }, options: {} },
          },
        });
        await says(60_000, 4_500 + 30_000);
      }));

    it('is not less for an improvement, which still was paid', () =>
      rolledBack(prisma, async (client) => {
        const books = await start(client);
        const before = await today(client, books);
        await books.spend('5000.00', '2026-08-20', 'IMPROVEMENTS');
        const after = await today(client, books);
        after.forEach((metrics, index) => {
          const { capRate, cashOnCash, estimated, rateMonths } = before[index]!;
          // Nor do the records begin with it: the first rent came in October.
          expect(metrics).toMatchObject({ capRate, cashOnCash, estimated, rateMonths });
        });
        const range = resolvePeriod('CUSTOM', now, { from: '2026-08', to: '2026-12' });
        const { actual } = await strict(client, books, range);
        for (const metrics of await shown(client, books, range)) {
          // $6,000 of rent, one repair, five loan payments, and the new roof.
          expect(metrics).toMatchObject({
            incomeCents: 600_000,
            expensesCents: 30_000,
            noiCents: 570_000,
            improvementsCents: 500_000,
            cashFlowCents: 570_000 - 500_000 - 500_000,
          });
          expect(metrics.cashFlowCents).toBe(actual.cashFlow.value);
          expect(metrics.noiCents).toBe(actual.noi.value);
        }
      }));

    it('is there before the first rent, if there is a lease', () =>
      rolledBack(prisma, async (client) => {
        const books = await buy(client);
        for (const metrics of await today(client, books))
          expect(metrics).toMatchObject({ capRate: null, cashOnCash: null, estimated: 'none' });
        await books.lease({
          unitId: books.unitId,
          startDate: d('2027-02-01'),
          endDate: d('2028-01-31'),
          monthlyRent: '2000.00',
        });
        // Nothing comes in this month and the next.
        for (const metrics of await today(client, books))
          expect(metrics).toMatchObject({
            incomeCents: 0,
            estimated: 'all',
            capRate: expect.closeTo(2_000_000 / 24_000_000, 8),
            cashOnCash: expect.closeTo((2_000_000 - 1_200_000) / 6_000_000, 8),
          });
      }));

    it('is shared between its homes', () =>
      rolledBack(prisma, async (client) => {
        const books = await start(client);
        const { organizationId, propertyId, lease, unitId } = books;
        // A second home, let for half as much from January on.
        const other = await lease({
          startDate: d('2027-01-01'),
          endDate: d('2027-12-31'),
          monthlyRent: '1000.00',
        });
        const own = await loadPropertyWorkspaceReturns(
          organizationId,
          propertyId,
          resolvePeriod('12M', now),
          client,
          now,
        );
        const home = (id: string) => own!.units.find((unit) => unit.unitId === id)!.metrics;
        // Two thirds of the price, the repair and the loan belong to the first one.
        expect(own!.property.metrics.capRate).toBeCloseTo(3_270_000 / 24_000_000, 8);
        expect(home(unitId).capRate).toBeCloseTo((2_400_000 - 20_000) / 16_000_000, 8);
        expect(home(other.unitId).capRate).toBeCloseTo((900_000 - 10_000) / 8_000_000, 8);
        expect(home(other.unitId).cashOnCash).toBeCloseTo((890_000 - 400_000) / 2_000_000, 8);
      }));

    it('has the costs of one home with that home alone', () =>
      rolledBack(prisma, async (client) => {
        const books = await start(client);
        const { organizationId, propertyId, lease, unitId } = books;
        const other = await lease({
          startDate: d('2027-01-01'),
          endDate: d('2027-12-31'),
          monthlyRent: '1000.00',
        });
        const spend = (unitId: string | null, amountCents: number, everyMonths?: 1) =>
          saveExpense(
            organizationId,
            null,
            {
              ...{ propertyId, unitId, amountCents, everyMonths, occurredOn: d('2026-12-01') },
              ...{ category: 'HOA', vendor: null, description: null },
            },
            client,
            now,
          );
        // Once for the second one, every month for the first one, and every month for both: ten
        // times until September, when the year that began with the first rent is over.
        await spend(other.unitId, 50_000);
        await spend(unitId, 10_000, 1);
        await spend(null, 3_000, 1);
        const own = await loadPropertyWorkspaceReturns(
          organizationId,
          propertyId,
          resolvePeriod('12M', now),
          client,
          now,
        );
        const home = (id: string) => own!.units.find((unit) => unit.unitId === id)!.metrics;
        const shared = 30_000 + 10 * 3_000;
        expect(own!.property.metrics.capRate).toBeCloseTo(
          (3_300_000 - shared - 50_000 - 100_000) / 24_000_000,
          8,
        );
        expect(home(unitId).capRate).toBeCloseTo(
          (2_400_000 - (shared * 2) / 3 - 100_000) / 16_000_000,
          8,
        );
        expect(home(other.unitId).capRate).toBeCloseTo(
          (900_000 - shared / 3 - 50_000) / 8_000_000,
          8,
        );
      }));

    it('has what one home brings in besides its rent with that home alone', () =>
      rolledBack(prisma, async (client) => {
        const { organizationId, propertyId, lease, unitId, earn } = await start(client);
        const other = await lease({
          ...{ startDate: d('2027-01-01'), endDate: d('2027-12-31'), monthlyRent: '1000.00' },
        });
        // Once for the second one, every month for the first one, and every month for both.
        await earn(50_000, '2026-12-01', { unitId: other.unitId });
        await earn(10_000, '2026-12-01', { unitId, everyMonths: 1 });
        await earn(3_000, '2026-12-01', { category: 'LAUNDRY', everyMonths: 1 });
        const own = await loadPropertyWorkspaceReturns(
          ...([organizationId, propertyId, resolvePeriod('12M', now), client, now] as const),
        );
        const home = (id: string) => own!.units.find((unit) => unit.unitId === id)!.metrics;
        const shared = 10 * 3_000 - 30_000;
        const rates = [own!.property.metrics, home(unitId), home(other.unitId)].map(
          ({ capRate }) => capRate,
        );
        expect(rates).toEqual([
          expect.closeTo((3_300_000 + shared + 50_000 + 100_000) / 24_000_000, 8),
          expect.closeTo((2_400_000 + (shared * 2) / 3 + 100_000) / 16_000_000, 8),
          expect.closeTo((900_000 + shared / 3 + 50_000) / 8_000_000, 8),
        ]);
      }));

    it('is not estimated once there are records of twelve months', () =>
      rolledBack(prisma, async (client) => {
        const books = await start(client);
        await books.spend('100.00', '2026-02-20');
        for (const metrics of await today(client, books)) expect(metrics.estimated).toBe('all');
        await books.spend('100.00', '2026-01-20');
        for (const metrics of await today(client, books))
          expect(metrics).toMatchObject({
            estimated: 'none',
            rateMonths: 12,
            capRate: expect.closeTo((600_000 - 50_000) / 24_000_000, 8),
            cashOnCash: expect.closeTo((550_000 - 500_000) / 6_000_000, 8),
          });
      }));

    it('begins with the first rent, other income or cost', () =>
      rolledBack(prisma, async (client) => {
        const { organizationId, propertyId, spend, earn } = await start(client);
        const held = await depositsIn(organizationId, client, now);
        const first = () => firstRecords(client, organizationId, held, propertyId);
        expect(await first()).toEqual(new Map([[propertyId, '2026-10']]));
        await spend('12.00', '2026-08-31');
        expect(await first()).toEqual(new Map([[propertyId, '2026-08']]));
        await earn(100, '2026-07-31');
        expect(await first()).toEqual(new Map([[propertyId, '2026-07']]));

        const other = await start(client);
        const empty = await client.property.create({
          data: {
            organizationId,
            name: 'Elm House',
            type: 'SINGLE_UNIT',
            street: '18 Elm St',
            city: 'Austin',
            state: 'TX',
            postalCode: '78701',
          },
        });
        expect(await firstRecords(client, organizationId, held)).toEqual(await first());
        expect(await firstRecords(client, organizationId, held, empty.id)).toEqual(new Map());
        expect(await firstRecords(client, organizationId, held, other.propertyId)).toEqual(
          new Map(),
        );
      }));
  },
);
