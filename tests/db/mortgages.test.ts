import { afterAll, describe, expect, it } from 'vitest';
import type { PrismaClient } from '@prisma/client';
import { connect } from '@/lib/db/connect';
import { ensureRentCharges } from '@/lib/ledger/store';
import { loadPropertyWorkspaceReturns } from '@/lib/metrics/queries';
import type { MortgageInput } from '@/lib/mortgages/core';
import {
  listMortgages,
  loanPayments,
  MortgageError,
  removeMortgage,
  saveMortgage,
} from '@/lib/mortgages/service';
import { propertiesDb } from '@/lib/properties/data';
import type { PropertyRoiInputs } from '@/lib/properties/roi-inputs';
import { actualReturnsService } from '@/lib/returns/actual-service';
import { resolvePeriod } from '@/lib/returns/period';
import { loadReturnsOverview } from '@/lib/returns/queries';
import { createLandlord, d } from './landlord';
import { rolledBack } from './rolled-back';

const now = new Date('2026-12-23T18:00:00Z');
const year = resolvePeriod('12M', now);
const entered = (over: Partial<MortgageInput> = {}): MortgageInput => ({
  monthlyCents: 100_000,
  firstPaymentOn: d('2022-03-01'),
  lastPaymentOn: null,
  lender: 'Lone Oak Bank',
  amountCents: null,
  rate: null,
  ...over,
});

/** Run after db:migrate with RUN_DB_INTEGRATION=1 and DATABASE_URL set. */
describe.skipIf(process.env.RUN_DB_INTEGRATION !== '1')('mortgages', () => {
  const prisma = connect();
  afterAll(() => prisma.$disconnect());

  /** A landlord with one property that was added a while ago and collected rent since June. */
  async function start(client: PrismaClient, addedOn = '2026-06-10') {
    const landlord = await createLandlord(client, now);
    const { id: propertyId } = await client.property.update({
      where: {
        id: (
          await client.property.findFirstOrThrow({
            where: { organizationId: landlord.organizationId },
          })
        ).id,
      },
      data: {
        createdAt: d(addedOn),
        purchasePrice: '400000',
        downPayment: '100000',
        loanAmount: '300000',
      },
    });
    const { id: leaseId } = await landlord.lease();
    await landlord.pay(leaseId, '1850.00', '2026-07-02');
    const { organizationId } = landlord;
    const save = (input: MortgageInput, id: string | null = null, to = propertyId) =>
      saveMortgage(organizationId, id, to, input, client);
    const paid = async (range = { start: year.start, end: year.end }) =>
      (await loanPayments(organizationId, range, { now, client })).get(propertyId);
    return { ...landlord, propertyId, leaseId, save, paid };
  }

  it('count once they are due, from the month the records of the property begin', () =>
    rolledBack(prisma, async (client) => {
      const { organizationId, propertyId, leaseId, pay, save, paid } = await start(client);
      expect(await paid()).toBeUndefined();
      await save(entered());
      // June to December: the property is known since June.
      expect(await paid()).toEqual({ payments: Array(7).fill(100_000), since: d('2026-06-01') });
      // One that falls on the 24th is not due yet.
      await save(entered({ firstPaymentOn: d('2026-11-24'), monthlyCents: 1 }));
      expect((await paid())!.payments.filter((cents) => cents === 1)).toHaveLength(1);

      // What came in or went out on an earlier day moves the beginning.
      const laundry = { organizationId, propertyId, category: 'LAUNDRY' as const, amount: '10' };
      await client.otherIncome.create({ data: { ...laundry, receivedOn: d('2026-05-31') } });
      expect((await paid())!.since).toEqual(d('2026-05-01'));
      await client.expense.create({
        data: {
          organizationId,
          propertyId,
          category: 'TAXES',
          amount: '10',
          occurredOn: d('2026-04-30'),
        },
      });
      expect((await paid())!.since).toEqual(d('2026-04-01'));
      await pay(leaseId, '1850.00', '2026-02-03');
      expect((await paid())!.since).toEqual(d('2026-02-01'));
      // Money that never came moves nothing.
      await client.payment.updateMany({
        where: { paidAt: d('2026-02-03'), leaseId },
        data: { status: 'FAILED' },
      });
      expect((await paid())!.since).toEqual(d('2026-04-01'));
    }));

  it('lower the cash flow everywhere alike', () =>
    rolledBack(prisma, async (client) => {
      const { organizationId, propertyId, home, save } = await start(client);
      await home();
      await save(entered());
      const overview = await loadReturnsOverview(organizationId, year, client, now);
      const workspace = await loadPropertyWorkspaceReturns(
        organizationId,
        propertyId,
        year,
        client,
        now,
      );
      const strict = await actualReturnsService(
        { organizationId, role: 'MANAGER' },
        client,
        () => now,
      ).load({ propertyId, from: '2026-01-01', to: '2026-12-31' });
      const expected = {
        incomeCents: 185_000,
        debtServiceCents: 700_000,
        cashFlowCents: 185_000 - 700_000,
        cashInvestedCents: 10_000_000,
      };
      expect(overview.properties[0]!.metrics).toMatchObject(expected);
      expect(overview.portfolio!.metrics).toMatchObject(expected);
      expect(workspace!.property.metrics).toMatchObject(expected);
      if (!strict.ok) throw new Error(strict.code);
      expect(strict.data.debtService.actual).toMatchObject({
        status: 'recorded',
        cents: 700_000,
        coverage: { status: 'partial', recordedFrom: '2026-06-01' },
      });
      // The homes of a property share its loan.
      const homes = workspace!.units.map(({ metrics }) => metrics.debtServiceCents);
      expect(homes.reduce((sum, cents) => sum + cents, 0)).toBe(700_000);
    }));

  it('leave a property without a known loan size out of cash-on-cash', () =>
    rolledBack(prisma, async (client) => {
      const { organizationId, propertyId, save } = await start(client);
      await client.property.update({
        where: { id: propertyId },
        data: { downPayment: null, loanAmount: null },
      });
      const metrics = async () =>
        (await loadReturnsOverview(organizationId, year, client, now)).portfolio!.metrics;
      expect(await metrics()).toMatchObject({ cashInvestedCents: 40_000_000 });
      await save(entered());
      expect(await metrics()).toMatchObject({ cashInvestedCents: null, cashOnCash: null });
      expect((await metrics()).capRate).not.toBeNull();
    }));

  it('count what was put down by the price and the loan as they were last given', () =>
    rolledBack(prisma, async (client) => {
      const { organizationId, propertyId, save } = await start(client);
      await ensureRentCharges(organizationId, d('2026-07-02'), client);
      await save(entered());
      await client.expense.create({
        data: {
          ...{ organizationId, propertyId, category: 'INSURANCE', amount: '100' },
          occurredOn: d('2026-07-05'),
        },
      });
      const cash = async () => {
        const overview = await loadReturnsOverview(organizationId, year, client, now);
        const own = await actualReturnsService(
          { organizationId, role: 'MANAGER', areas: [] },
          client,
          () => now,
        ).load({ propertyId, from: '2026-07-01', to: '2026-12-31' });
        if (!own.ok) throw new Error(own.code);
        const { cashFlow, periodCashOnCash } = own.data.actual;
        return [
          overview.portfolio!.metrics.cashInvestedCents,
          Math.round(cashFlow.value! / periodCashOnCash.value!),
        ];
      };
      const change = (input: PropertyRoiInputs['input']) =>
        propertiesDb(organizationId, client).updateRoiInputs(propertyId, {
          ...{ version: 1, options: {} },
          input,
        });
      expect(await cash()).toEqual([10_000_000, 10_000_000]);
      await change({ purchase: { purchasePrice: 500_000 } });
      expect(await cash()).toEqual([20_000_000, 20_000_000]);
      await change({ financing: { loanAmount: 450_000 } });
      expect(await cash()).toEqual([5_000_000, 5_000_000]);
      // The loan isn't given, but how much of the price was put down.
      await client.property.update({ where: { id: propertyId }, data: { loanAmount: null } });
      await change({ financing: { downPaymentPercent: 30 } });
      expect(await cash()).toEqual([15_000_000, 15_000_000]);
    }));

  it('are listed with those that go on first, and can be put right or removed', () =>
    rolledBack(prisma, async (client) => {
      const { organizationId, propertyId, save } = await start(client);
      await save(entered({ lender: 'First', lastPaymentOn: d('2024-05-01') }));
      await save(entered({ lender: 'Second', firstPaymentOn: d('2024-06-01') }));
      await save(entered({ lender: 'Third', firstPaymentOn: d('2025-01-01') }));
      const list = () => listMortgages(organizationId, propertyId, client);
      const lenders = async () => (await list()).map(({ lender }) => lender);
      expect(await lenders()).toEqual(['Third', 'Second', 'First']);

      const [third] = await list();
      await save(entered({ monthlyCents: 98_765, lender: null }), third!.id);
      expect((await list()).find(({ id }) => id === third!.id)).toMatchObject({
        monthlyCents: 98_765,
        firstPaymentOn: d('2022-03-01'),
        lender: null,
        propertyId,
      });
      await removeMortgage(organizationId, third!.id, client);
      expect(await lenders()).toEqual(['Second', 'First']);
      await expect(save(entered(), third!.id)).rejects.toThrow(MortgageError);
    }));

  it('stay within the organization', () =>
    rolledBack(prisma, async (client) => {
      const mine = await start(client);
      const theirs = await start(client);
      await theirs.save(entered());
      const [loan] = await listMortgages(theirs.organizationId, undefined, client);
      expect(await listMortgages(mine.organizationId, undefined, client)).toEqual([]);
      expect(await listMortgages(mine.organizationId, theirs.propertyId, client)).toEqual([]);
      await expect(mine.save(entered(), null, theirs.propertyId)).rejects.toThrow(MortgageError);
      await expect(mine.save(entered({ monthlyCents: 1 }), loan!.id)).rejects.toThrow(
        MortgageError,
      );
      await removeMortgage(mine.organizationId, loan!.id, client);
      expect(await listMortgages(theirs.organizationId, undefined, client)).toEqual([loan]);
    }));
});
