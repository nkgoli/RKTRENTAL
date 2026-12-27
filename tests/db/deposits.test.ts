import { afterAll, describe, expect, it } from 'vitest';
import type { PrismaClient, ChargeKind, PaymentStatus, Prisma } from '@prisma/client';
import { connect } from '@/lib/db/connect';
import { owedCharges } from '@/lib/ledger/core';
import { depositsIn } from '@/lib/ledger/deposits';
import { leaseTerms, toLedgerCharge, toLedgerPayment } from '@/lib/ledger/store';
import { loadPropertyWorkspaceReturns } from '@/lib/metrics/queries';
import { loadMoney } from '@/lib/money/load';
import { allocateReceipts, type ActualCharge, type ActualPayment } from '@/lib/returns/actual';
import { loadCollectionSeries } from '@/lib/returns/collected';
import { resolvePeriod } from '@/lib/returns/period';
import { loadReturnsOverview } from '@/lib/returns/queries';
import { createLandlord, d } from './landlord';
import { rolledBack } from './rolled-back';

const now = new Date('2026-12-23T18:00:00Z');

/** Run after db:migrate with RUN_DB_INTEGRATION=1 and DATABASE_URL set. */
describe.skipIf(process.env.RUN_DB_INTEGRATION !== '1')('deposits', () => {
  const prisma = connect();
  afterAll(() => prisma.$disconnect());

  type Books = Awaited<ReturnType<typeof createLandlord>>;
  /** A lease from July with a deposit and a second one for a pet, all of it due on its first day. */
  async function movedIn(client: PrismaClient, { organizationId, lease }: Books, over = {}) {
    const row = await lease({
      startDate: d('2026-07-01'),
      endDate: d('2027-06-30'),
      monthlyRent: '1000.00',
      ...over,
    });
    const charge = (
      kind: 'RENT' | 'DEPOSIT' | 'OTHER',
      amount: string,
      on: string,
      about: string,
    ) =>
      client.charge.create({
        data: { organizationId, leaseId: row.id, kind, amount, dueDate: d(on), description: about },
      });
    await charge('RENT', '1000.00', '2026-07-01', `rent:${row.id}:2026-07`);
    await charge('DEPOSIT', '1000.00', '2026-07-01', 'Security deposit');
    await charge('DEPOSIT', '300.00', '2026-07-01', 'Pet deposit');
    await charge('OTHER', '50.00', '2026-07-01', 'Move-in fee');
    await charge('RENT', '1000.00', '2026-08-01', `rent:${row.id}:2026-08`);
    return { ...row, charge };
  }
  /** What the query says went to deposits, by day, once it agrees with the ledger on every payment. */
  async function held(client: PrismaClient, organizationId: string) {
    const rows = await client.$queryRaw<
      { paymentId: string; amount: unknown }[]
    >`${await depositsIn(organizationId, client, now)}`;
    const found = new Map(rows.map((row) => [row.paymentId, Math.round(Number(row.amount) * 100)]));
    const leases = await client.lease.findMany({
      where: { organizationId },
      include: { charges: { orderBy: [{ dueDate: 'asc' }, { id: 'asc' }] }, payments: true },
    });
    const days: Record<string, number> = {};
    for (const lease of leases) {
      const payments = lease.payments.map(toLedgerPayment);
      const applied = allocateReceipts(
        owedCharges(
          leaseTerms(lease),
          lease.charges.map(toLedgerCharge),
          payments,
        ) as ActualCharge[],
        payments.filter(({ status }) => status === 'SUCCEEDED') as ActualPayment[],
        now,
      );
      for (const payment of lease.payments) {
        const cents = found.get(payment.id) ?? 0;
        expect(cents, `${payment.paidAt?.toISOString()}`).toBe(
          applied.get(payment.id)?.DEPOSIT ?? 0,
        );
        if (cents) days[(payment.paidAt ?? payment.createdAt).toISOString().slice(0, 10)] = cents;
      }
    }
    return days;
  }

  it('are what the ledger settles them with', () =>
    rolledBack(prisma, async (client) => {
      const books = await createLandlord(client, now);
      const { organizationId, pay } = books;
      const [part, whole] = [await movedIn(client, books), await movedIn(client, books)];
      // The rent first, also the next one, then both deposits, then the fee and money paid ahead.
      await pay(part.id, '1400.00', '2026-07-02');
      await pay(part.id, '800.00', '2026-07-09');
      await pay(part.id, '700.00', '2026-08-03');
      await pay(part.id, '5000.00', '2026-08-04');
      await pay(part.id, '900.00', '2026-08-05', 'PENDING');
      await pay(whole.id, '3350.00', '2026-07-03');
      expect(await held(client, organizationId)).toEqual({
        '2026-07-02': 40_000,
        '2026-07-09': 80_000,
        '2026-08-04': 10_000,
        '2026-07-03': 130_000,
      });
    }));

  it('are found without reading a ledger to its end, whatever was charged and paid on it', () =>
    rolledBack(prisma, async (client) => {
      const books = await createLandlord(client, now);
      const { organizationId, lease } = books;
      // Always the same numbers, in no order: a linear congruential generator.
      let seed = 81;
      const upTo = (count: number) => (seed = (seed * 48_271) % 2_147_483_647) % count;
      const one = <T>(...of: T[]) => of[upTo(of.length)];
      const day = (after: number) => new Date(d('2026-01-01').getTime() + after * 86_400_000);
      const charges: Prisma.ChargeCreateManyInput[] = [];
      const payments: Prisma.PaymentCreateManyInput[] = [];
      for (let count = 0; count < 150; count++) {
        const left = one(true, false, false);
        const { id: leaseId } = await lease({
          startDate: d('2026-01-01'),
          endDate: one(d('2026-06-30'), d('2026-12-31')),
          monthlyRent: '100.00',
          ...(left ? { status: one('ENDED', 'TERMINATED'), moveOutDate: one(null, day(150)) } : {}),
          ...(left ? {} : { status: 'DRAFT' as const }),
        });
        const charge = (kind: ChargeKind, amount: number, dueDate: Date) =>
          charges.push({
            organizationId,
            leaseId,
            kind,
            amount,
            dueDate,
            description: `${upTo(9)}`,
          });
        for (let month = 0; month < 7; month++)
          charge('RENT', one(100, 100, 100, 60, 0), new Date(Date.UTC(2026, month, one(1, 1, 5))));
        for (let more = upTo(3); more >= 0; more--)
          charge('DEPOSIT', one(100, 150, 40), day(one(0, 0, upTo(200))));
        for (let more = upTo(3); more > 0; more--)
          charge(one('LATE_FEE', 'OTHER'), one(10, 25, 100), day(upTo(210)));
        for (let more = upTo(12); more > 0; more--) {
          const paidAt = one(day(upTo(230) - 20), day(upTo(40)), null);
          const status = one<PaymentStatus>(
            'SUCCEEDED',
            'SUCCEEDED',
            'SUCCEEDED',
            'SUCCEEDED',
            'REFUNDED',
          );
          payments.push({
            organizationId,
            leaseId,
            amount: one(100, 100, 200, 110, 50, 10, 35, 260),
            status,
            paidAt,
            refundedAt: status === 'REFUNDED' ? one(null, day(upTo(230))) : null,
            createdAt: paidAt ?? day(upTo(230)),
          });
        }
      }
      await client.charge.createMany({ data: charges });
      await client.payment.createMany({ data: payments });
      expect(Object.keys(await held(client, organizationId)).length).toBeGreaterThan(50);
    }));

  it('are no longer held once they are given back', () =>
    rolledBack(prisma, async (client) => {
      const books = await createLandlord(client, now);
      const { organizationId, pay } = books;
      const refund = async (leaseId: string, amount: string, at: string, back: string | null) => {
        const { id } = await pay(leaseId, amount, at);
        await client.payment.update({
          where: { id },
          data: { status: 'REFUNDED', refundedAt: back && d(back) },
        });
      };
      const left = { status: 'ENDED', moveOutDate: d('2026-08-31') } as const;
      // The security deposit back after moving out, the pet deposit kept.
      const over = await movedIn(client, books, left);
      await pay(over.id, '1000.00', '2026-07-01');
      await refund(over.id, '1000.00', '2026-07-02', '2026-09-04');
      await pay(over.id, '1350.00', '2026-08-01');
      // Both of them, by a refund from before the day of refunds was kept.
      const old = await movedIn(client, books, left);
      await refund(old.id, '1300.00', '2026-07-04', null);
      await pay(old.id, '2050.00', '2026-07-05');
      // A payment that was made twice went back while they lived there: the deposits are still held.
      const twice = await movedIn(client, books, left);
      await refund(twice.id, '2350.00', '2026-07-06', '2026-07-10');
      await pay(twice.id, '2350.00', '2026-07-07');
      const running = await movedIn(client, books);
      await refund(running.id, '2350.00', '2026-07-08', '2026-07-10');
      await pay(running.id, '2350.00', '2026-07-11');
      expect(await held(client, organizationId)).toEqual({
        '2026-08-01': 30_000,
        '2026-07-07': 130_000,
        '2026-07-11': 130_000,
      });
    }));

  it('are left out of what was earned', () =>
    rolledBack(prisma, async (client) => {
      const books = await createLandlord(client, now);
      const { organizationId, pay } = books;
      const home = await movedIn(client, books);
      await pay(home.id, '2400.00', '2026-07-02');
      await pay(home.id, '1000.00', '2026-08-02');
      const { id: propertyId } = await client.property.findFirstOrThrow({
        where: { organizationId },
      });
      const money = await loadMoney(organizationId, now, client);
      expect(money.books[0].rent).toEqual({ '2026-07': 110_000, '2026-08': 100_000 });

      const period = resolvePeriod('CUSTOM', now, { from: '2026-07', to: '2026-08' });
      const { portfolio } = await loadReturnsOverview(organizationId, period, client, now);
      const building = await loadPropertyWorkspaceReturns(
        organizationId,
        propertyId,
        period,
        client,
        now,
      );
      const series = await loadCollectionSeries(organizationId, now, 6, client);
      expect({
        returns: portfolio?.metrics.incomeCents,
        building: building?.property.collectedCents,
        series: series.map(({ key, collectedCents }) => [key, collectedCents]).slice(0, 2),
      }).toEqual({
        returns: 210_000,
        building: 210_000,
        series: [
          ['2026-07', 110_000],
          ['2026-08', 100_000],
        ],
      });
    }));
});
