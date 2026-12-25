import { afterAll, describe, expect, it } from 'vitest';
import { PrismaClient } from '@prisma/client';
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
    const prisma = new PrismaClient();
    afterAll(() => prisma.$disconnect());

    /**
     * Bought in August for $240,000 with $60,000 of their own. The deposit came in September, the
     * rent of $2,000 since October, and there was one repair.
     */
    async function start(client: PrismaClient) {
      const books = await createLandlord(client, now);
      const { organizationId, lease, pay } = books;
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
        },
        client,
      );
      const { id: leaseId, unitId } = await lease({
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
      const spend = (amount: string, on: string) =>
        client.expense.create({
          data: { organizationId, propertyId, category: 'REPAIRS', amount, occurredOn: d(on) },
        });
      await spend('300.00', '2026-11-10');
      return { ...books, propertyId, unitId, spend };
    }

    it('is the same on every page, whatever the range', () =>
      rolledBack(prisma, async (client) => {
        const { organizationId, propertyId, unitId } = await start(client);
        const shown = async (period: ResolvedPeriod) => {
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
          const last = new Date(period.end.getTime() - 1).toISOString().slice(0, 10);
          const strict = await actualReturnsService(
            { organizationId, role: 'MANAGER' },
            client,
            () => now,
          ).load({ propertyId, from: period.start.toISOString().slice(0, 10), to: last });
          if (!strict.ok) throw new Error(strict.code);
          const all = [
            properties[0]!.metrics,
            portfolio!.metrics,
            own!.property.metrics,
            own!.units.find((home) => home.unitId === unitId)!.metrics,
          ];
          return {
            all,
            estimate: strict.data.estimates.annualizedCapRate.value,
            flow: strict.data.actual.cashFlow.value,
          };
        };
        // $5,700 in three months, less three payments on the loan of $1,000.
        const rates = {
          rateMonths: 3,
          capRate: (570_000 * 4) / 24_000_000,
          cashOnCash: (270_000 * 4) / 6_000_000,
        };
        const ranges = [
          resolvePeriod('12M', now),
          resolvePeriod('YTD', now),
          resolvePeriod('5Y', now),
          resolvePeriod('CUSTOM', now, { from: '2026-08', to: '2026-12' }),
          resolvePeriod('CUSTOM', now, { from: '2026-10', to: '2026-12' }),
        ];
        for (const range of ranges) {
          const { all, estimate, flow } = await shown(range);
          for (const metrics of all) {
            expect(metrics.rateMonths, range.label).toBe(rates.rateMonths);
            expect(metrics.capRate, range.label).toBeCloseTo(rates.capRate, 8);
            expect(metrics.cashOnCash, range.label).toBeCloseTo(rates.cashOnCash, 8);
            // The loan was paid in August and September too, when they are part of the range.
            expect(metrics.cashFlowCents).toBe(range === ranges[4] ? 270_000 : 70_000);
            expect(metrics.cashFlowCents).toBe(flow);
          }
          expect(estimate, range.label).toBeCloseTo(rates.capRate, 8);
        }

        const money = await loadMoney(organizationId, now, client);
        for (const span of ['2026-12', '2026']) {
          const metrics = returnsOf(money.books, span, money);
          expect(metrics.rateMonths).toBe(rates.rateMonths);
          expect(metrics.capRate).toBeCloseTo(rates.capRate, 8);
          expect(metrics.cashOnCash).toBeCloseTo(rates.cashOnCash, 8);
        }

        // Before the first rent there is no return, although the loan was paid.
        const early = resolvePeriod('CUSTOM', now, { from: '2026-08', to: '2026-09' });
        for (const metrics of (await shown(early)).all)
          expect(metrics).toMatchObject({
            capRate: null,
            cashOnCash: null,
            roi: null,
            cashFlowCents: -200_000,
          });
        expect(returnsOf(money.books, '2026-09', money)).toMatchObject({ capRate: null });
      }));

    it('begins with the first rent or cost', () =>
      rolledBack(prisma, async (client) => {
        const { organizationId, propertyId, spend } = await start(client);
        const first = () => firstRecords(client, organizationId, propertyId);
        expect(await first()).toEqual(new Map([[propertyId, '2026-10']]));
        await spend('12.00', '2026-08-31');
        expect(await first()).toEqual(new Map([[propertyId, '2026-08']]));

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
        expect(await firstRecords(client, organizationId)).toEqual(await first());
        expect(await firstRecords(client, organizationId, empty.id)).toEqual(new Map());
        expect(await firstRecords(client, organizationId, other.propertyId)).toEqual(new Map());
      }));
  },
);
