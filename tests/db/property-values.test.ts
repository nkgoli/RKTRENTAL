import { afterAll, describe, expect, it } from 'vitest';
import type { PrismaClient } from '@prisma/client';
import { connect } from '@/lib/db/connect';
import { loadPropertyWorkspaceReturns } from '@/lib/metrics/queries';
import { returnsOf } from '@/lib/money/books';
import { loadMoney } from '@/lib/money/load';
import { saveMortgage } from '@/lib/mortgages/service';
import { propertiesDb } from '@/lib/properties/data';
import { loadRemoval } from '@/lib/properties/removal';
import { actualReturnsService } from '@/lib/returns/actual-service';
import { monthsIn, resolvePeriod } from '@/lib/returns/period';
import { loadReturnsOverview } from '@/lib/returns/queries';
import { ValueError, type ValueInput } from '@/lib/worth/core';
import { listValues, removeValue, saveValue } from '@/lib/worth/service';
import { createLandlord, d } from './landlord';
import { rolledBack } from './rolled-back';

const now = new Date('2026-12-23T18:00:00Z');
const year = resolvePeriod('12M', now);
/** In cents. */
const k = (thousands: number) => thousands * 100_000;
const entered = (thousands: number, day: string, source: string | null = null): ValueInput => ({
  amountCents: k(thousands),
  valuedOn: d(day),
  source,
});

const house = {
  ...{ name: 'Elm House', type: 'SINGLE_UNIT' as const },
  ...{ street: '18 Elm St', city: 'Austin', state: 'TX', postalCode: '78701' },
};

/** Run after db:migrate with RUN_DB_INTEGRATION=1 and DATABASE_URL set. */
describe.skipIf(process.env.RUN_DB_INTEGRATION !== '1')('what a property is worth', () => {
  const prisma = connect();
  afterAll(() => prisma.$disconnect());

  /** Bought for $400,000 in March 2022 with a loan, and let for $1,850 a month since last year. */
  async function start(client: PrismaClient) {
    const landlord = await createLandlord(client, now);
    const { organizationId } = landlord;
    const { id: propertyId } = await client.property.findFirstOrThrow({
      where: { organizationId },
    });
    await client.property.update({
      where: { id: propertyId },
      data: {
        ...{ purchasePrice: '400000', downPayment: '100000', loanAmount: '300000' },
        roiInputs: {
          version: 1,
          input: { purchase: { acquisitionDate: '2022-03-14T00:00:00.000Z' } },
          options: {},
        },
      },
    });
    const { id: leaseId } = await landlord.lease();
    for (const month of [...monthsIn(year), '2025-11', '2025-10'])
      await landlord.pay(leaseId, '1850.00', `${month}-02`);
    const save = (input: ValueInput, id: string | null = null, to = propertyId) =>
      saveValue(organizationId, id, to, input, client);
    const values = () => listValues(organizationId, propertyId, client);
    const overview = (period = year) => loadReturnsOverview(organizationId, period, client, now);
    return { ...landlord, propertyId, leaseId, save, values, overview };
  }

  it('is entered, put right and removed', () =>
    rolledBack(prisma, async (client) => {
      const { organizationId, propertyId, save, values } = await start(client);
      await save(entered(450, '2026-12-01', 'Appraisal'));
      await save(entered(415, '2025-01-03'));
      const [first, last] = await values();
      expect([first, last]).toEqual([
        { id: first.id, propertyId, cents: k(415), on: '2025-01-03', source: null },
        { id: last.id, propertyId, cents: k(450), on: '2026-12-01', source: 'Appraisal' },
      ]);
      // It stays with its property, whatever comes with it.
      await save(entered(460, '2026-12-02', 'Broker'), last.id, 'another');
      expect((await values())[1]).toEqual({
        ...{ id: last.id, propertyId, cents: k(460), on: '2026-12-02', source: 'Broker' },
      });
      await removeValue(organizationId, last.id, client);
      expect(await values()).toEqual([first]);
      await expect(save(entered(460, '2026-12-02'), last.id)).rejects.toThrow(
        new ValueError('This value was removed.'),
      );
      // Twice is as good as once.
      await removeValue(organizationId, last.id, client);
    }));

  it('is one a day', () =>
    rolledBack(prisma, async (client) => {
      const { organizationId, propertyId, save, values } = await start(client);
      await save(entered(450, '2026-12-01'));
      await save(entered(440, '2026-11-01'));
      const [november] = await values();
      for (const id of [null, november.id])
        await expect(
          client.$transaction((tx) =>
            saveValue(organizationId, id, propertyId, entered(1, '2026-12-01'), tx as PrismaClient),
          ),
        ).rejects.toMatchObject({ problems: { valuedOn: 'This day has a value already.' } });
      expect((await values()).map(({ cents }) => cents)).toEqual([k(440), k(450)]);
      // Its own day is no other one, and another property has days of its own.
      await save(entered(445, '2026-11-01'), november.id);
      const { id: elm } = await client.property.create({ data: { organizationId, ...house } });
      await save(entered(90, '2026-12-01'), null, elm);
    }));

  it('belongs to its landlord alone', () =>
    rolledBack(prisma, async (client) => {
      const { organizationId, save, values, overview } = await start(client);
      const other = await start(client);
      await save(entered(450, '2026-12-01'));
      const [mine] = await values();
      const [theirs, home] = [other.organizationId, other.propertyId];
      await expect(
        saveValue(theirs, mine.id, home, entered(1, '2026-12-05'), client),
      ).rejects.toThrow('This value was removed.');
      await expect(
        saveValue(theirs, null, mine.propertyId, entered(1, '2026-12-05'), client),
      ).rejects.toThrow('This property was removed.');
      await removeValue(theirs, mine.id, client);
      expect(await values()).toEqual([mine]);
      expect(await listValues(theirs, undefined, client)).toEqual([]);
      expect(await listValues(theirs, mine.propertyId, client)).toEqual([]);
      expect(await listValues(organizationId, undefined, client)).toEqual([mine]);
      expect((await overview()).properties[0].worth.values).toEqual([mine]);
      expect((await other.overview()).properties[0].worth.values).toEqual([]);
    }));

  it('is what the returns go by, everywhere alike', () =>
    rolledBack(prisma, async (client) => {
      const { organizationId, propertyId, save, overview, home } = await start(client);
      await home();
      const before = (await overview()).properties[0].metrics;
      expect(before).toMatchObject({ valueCents: k(400), assumed: 'all' });
      expect(before.capRate).toBeCloseTo((12 * 1850) / 400_000, 8);

      await save(entered(420, '2025-12-14'));
      await save(entered(450, '2026-12-14', 'Appraisal'));
      const report = await overview();
      const { metrics, worth } = report.properties[0];
      expect(metrics).toMatchObject({ valueCents: k(450), assumed: 'none' });
      expect(metrics.capRate).toBeCloseTo((12 * 1850) / 450_000, 8);
      // What went in stays what it was.
      expect(metrics.cashOnCash).toBe(before.cashOnCash);
      // $30,000 within a year.
      expect(metrics.appreciationCents).toBe(k(30));
      expect(metrics.roi).toBeCloseTo((12 * 1850 + 30_000) / 100_000, 8);
      expect(worth.purchase.boughtOn).toBe('2022-03-14');
      // Nobody entered a loan yet: it is what was borrowed.
      expect(worth.standing).toEqual({
        ...{ valueCents: k(450), owedCents: k(300), equityCents: k(150) },
      });
      expect(report.portfolio).toMatchObject({
        metrics: { valueCents: k(450), assumed: 'none' },
        worth: { standing: { ...worth.standing, known: 1 } },
      });

      const workspace = (await loadPropertyWorkspaceReturns(
        ...[organizationId, propertyId, year, client, now],
      ))!;
      expect(workspace.worth).toEqual(worth);
      expect(workspace.property.metrics).toMatchObject({
        ...{ valueCents: k(450), capRate: metrics.capRate, roi: metrics.roi, assumed: 'none' },
      });
      // A home has its part of it, by its rent.
      const shares = workspace.units.map((unit) => unit.metrics.valueCents ?? 0);
      expect(shares.reduce((sum, cents) => sum + cents, 0)).toBe(k(450));

      const money = await loadMoney(organizationId, now, client);
      expect(money.books[0].values).toEqual(worth.values);
      const rates = returnsOf(money.books, money.month, money);
      expect(rates.capRate).toBeCloseTo(metrics.capRate!, 8);
      expect(rates.roi).toBeCloseTo(metrics.roi!, 8);

      // A deal is judged by what was paid for it.
      const strict = await actualReturnsService(
        { organizationId, role: 'MANAGER' },
        client,
        () => now,
      ).load({ propertyId, from: '2026-01-01', to: '2026-12-31' });
      expect(JSON.stringify(strict)).not.toContain('450000');
    }));

  it('is that of each property for itself', () =>
    rolledBack(prisma, async (client) => {
      const { organizationId, save, overview } = await start(client);
      const { id: elm } = await client.property.create({ data: { organizationId, ...house } });
      await save(entered(450, '2026-12-01'));
      await save(entered(90, '2026-12-05'), null, elm);
      const { properties, portfolio } = await overview();
      const worthOf = (name: string) =>
        properties
          .find(({ propertyName }) => propertyName === name)!
          .worth.values.map(({ cents }) => cents);
      expect([worthOf('Maple Court'), worthOf('Elm House')]).toEqual([[k(450)], [k(90)]]);
      expect(portfolio!.worth.standing).toMatchObject({ valueCents: k(540), known: 2 });
      expect(portfolio!.metrics.valueCents).toBe(k(540));
      const { books } = await loadMoney(organizationId, now, client);
      expect(books.map(({ name, values }) => [name, values.map(({ cents }) => cents)])).toEqual([
        ['Elm House', [k(90)]],
        ['Maple Court', [k(450)]],
      ]);
    }));

  it('is what it was at the end of a time that is over', () =>
    rolledBack(prisma, async (client) => {
      const { organizationId, propertyId, save, overview } = await start(client);
      await save(entered(420, '2025-12-14'));
      await save(entered(450, '2026-12-14'));
      const loan = {
        ...{ monthlyCents: k(1), firstPaymentOn: d('2025-01-10'), lastPaymentOn: null },
        ...{ lender: null, amountCents: k(100), rate: 0 },
      };
      await saveMortgage(organizationId, null, propertyId, loan, client);
      const until = (from: string, to: string) =>
        overview(resolvePeriod('CUSTOM', now, { from, to }));
      const last = (await until('2025-10', '2025-11')).properties[0];
      expect(last.metrics).toMatchObject({ valueCents: k(400), assumed: 'all' });
      // Eleven payments until the end of November.
      expect(last.worth.standing).toEqual({
        ...{ valueCents: k(400), owedCents: k(89), equityCents: k(311) },
      });
      const december = (await until('2025-10', '2025-12')).properties[0];
      expect(december.metrics).toMatchObject({ valueCents: k(420), assumed: 'none' });
      // 45 months from March 14, 2022 to December 14, 2025.
      expect(december.metrics.appreciationCents).toBe(
        Math.round((Math.round((k(20) * 12) / 45) * 3) / 12),
      );
      expect(december.worth.standing.owedCents).toBe(k(88));
      // Twenty-four payments until today.
      const today = (await overview()).properties[0].worth.standing;
      expect(today).toEqual({ valueCents: k(450), owedCents: k(76), equityCents: k(374) });
      const workspace = await loadPropertyWorkspaceReturns(
        ...[
          organizationId,
          propertyId,
          resolvePeriod('CUSTOM', now, { from: '2025-10', to: '2025-11' }),
        ],
        ...[client, now],
      );
      expect(workspace!.worth.standing).toEqual(last.worth.standing);
    }));

  it('leaves out what is archived, and is named before a property is deleted', () =>
    rolledBack(prisma, async (client) => {
      const { organizationId } = await createLandlord(client, now);
      const { id } = await client.property.create({ data: { organizationId, ...house } });
      await saveValue(organizationId, null, id, entered(300, '2025-05-01'), client);
      await saveValue(organizationId, null, id, entered(310, '2026-05-01'), client);
      expect(await listValues(organizationId, undefined, client)).toHaveLength(2);
      const removal = await loadRemoval(organizationId, { propertyId: id }, client);
      expect(removal!.gone).toContain('2 property values');

      await client.property.update({ where: { id }, data: { archivedAt: now } });
      expect(await listValues(organizationId, undefined, client)).toEqual([]);
      // Its own page still shows them.
      expect(await listValues(organizationId, id, client)).toHaveLength(2);

      await client.property.delete({ where: { id } });
      expect(await client.propertyValue.count({ where: { organizationId } })).toBe(0);
      expect(await propertiesDb(organizationId, client).getProperty(id)).toBeNull();
    }));

  it('is more than nothing, and of a property of the same landlord', () =>
    rolledBack(prisma, async (client) => {
      const { organizationId, propertyId } = await start(client);
      const other = await start(client);
      const row = { organizationId, propertyId, amount: '1', valuedOn: d('2026-12-01') };
      const refused = (data: typeof row) =>
        expect(client.$transaction((tx) => tx.propertyValue.create({ data }))).rejects.toThrow();
      await refused({ ...row, amount: '0' });
      await refused({ ...row, amount: '-5' });
      await refused({ ...row, propertyId: other.propertyId });
      await client.propertyValue.create({ data: row });
    }));
});
