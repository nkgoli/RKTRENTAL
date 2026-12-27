import type { PrismaClient } from '@prisma/client';
import { afterAll, describe, expect, it } from 'vitest';
import { connect } from '@/lib/db/connect';
import { leaseTerms } from '@/lib/ledger';
import { setupKey } from '@/lib/ledger/lease-setup';
import { chargeFrom } from '@/lib/leases/monthly';
import { activateLease } from '@/lib/leases/service';
import { updateLeaseTerms } from '@/lib/leases/terms';
import { loadTenantPayView } from '@/lib/tenant-pay';
import { createLandlord, d } from './landlord';
import { notesOn } from './notes';
import { rolledBack } from './rolled-back';

const now = new Date('2026-12-22T15:00:00.000Z');
const day = (date: Date) => date.toISOString().slice(0, 10);

describe.skipIf(process.env.RUN_DB_INTEGRATION !== '1')('leases entered after they began', () => {
  const prisma = connect();
  afterAll(() => prisma.$disconnect());

  /** Entered in December, for somebody who moved in on another day. */
  async function entered(client: PrismaClient, startDate: string, change: object = {}) {
    const h = await createLandlord(client, now);
    const lease = await h.lease({
      startDate: d(startDate),
      endDate: d('2027-08-31'),
      term: 'FIXED',
      status: 'DRAFT',
      eSignStatus: 'NOT_SENT',
      deposit: '1000.00',
      moveInFee: '150.00',
      ...change,
    });
    await activateLease(h.organizationId, lease.id, client);
    await h.post();
    const add = (from: string) =>
      chargeFrom(h.organizationId, lease.id, from, 'Jordan Mills', { client, now });
    const charges = async () =>
      (
        await client.charge.findMany({
          where: { leaseId: lease.id },
          orderBy: [{ dueDate: 'asc' }, { amount: 'desc' }],
        })
      ).map(({ description, dueDate, amount }) => [
        description!.replace(`:${lease.id}`, ''),
        day(dueDate),
        Number(amount),
      ]);
    const terms = async () => client.lease.findUniqueOrThrow({ where: { id: lease.id } });
    const move = async (start: string) => {
      const { endDate, monthlyRent, deposit, lateFee, graceDays, term } = await terms();
      await updateLeaseTerms(
        h.organizationId,
        lease.id,
        {
          startDate: d(start),
          endDate,
          monthlyRent: String(monthlyRent),
          deposit: String(deposit),
          lateFee: String(lateFee),
          graceDays,
          term,
        } as Parameters<typeof updateLeaseTerms>[2],
        client,
        now,
      );
    };
    return { ...h, ...lease, leaseId: lease.id, add, charges, terms, move };
  }

  it('bills months from before only when somebody says so', () =>
    rolledBack(prisma, async (client) => {
      const h = await entered(client, '2026-09-01');
      expect(await h.rent(h.leaseId)).toEqual(['2026-12-01']);
      await h.add('2026-10-01');
      expect(await h.rent(h.leaseId)).toEqual(['2026-10-01', '2026-11-01', '2026-12-01']);
      // The tenant is asked for all of it.
      const view = await loadTenantPayView(h.organizationId, h.tenantId, now, client);
      expect(view!.amountDue.totalDueCents).toBe(3 * 185_000 + 100_000 + 15_000);
      const said = await notesOn(client, { leaseId: h.leaseId, kind: 'NOTE' });
      expect(said.map(({ message, actorName }) => [message, actorName])).toEqual([
        ['Rent added for Oct 2026 – Nov 2026', 'Jordan Mills'],
      ]);
      // The lease itself is as it was, and the rest can still follow.
      expect(leaseTerms(await h.terms())).toMatchObject({ term: 'FIXED', monthlyFrom: null });
      await expect(h.add('2026-10-01')).rejects.toThrow('This has changed. Reload the page.');
      await h.add('2026-09-01');
      expect(await h.rent(h.leaseId)).toHaveLength(4);
      await expect(h.add('2026-08-01')).rejects.toThrow('This has changed.');
      await expect(h.add('2027-01-01')).rejects.toThrow('This has changed.');
      expect(await h.post()).toBe(0);
    }));

  it('fills in what a first payment left out', () =>
    rolledBack(prisma, async (client) => {
      const h = await entered(client, '2026-08-10');
      // Its first days are charged with the start. A payment for November brings only that month.
      await h.pay(h.leaseId, '1850.00', '2026-11-03');
      await h.post();
      expect(await h.rent(h.leaseId)).toEqual(['2026-08-10', '2026-11-01', '2026-12-01']);
      await h.add('2026-09-01');
      expect(await h.rent(h.leaseId)).toEqual([
        '2026-08-10',
        '2026-09-01',
        '2026-10-01',
        '2026-11-01',
        '2026-12-01',
      ]);
    }));

  it('moves the deposit and the fees with the start, unless they are paid', () =>
    rolledBack(prisma, async (client) => {
      const h = await entered(client, '2026-12-01');
      expect(await h.charges()).toEqual([
        ['rent:2026-12', '2026-12-01', 1850],
        ['setup:deposit', '2026-12-01', 1000],
        ['setup:move-in-fee', '2026-12-01', 150],
      ]);
      await h.move('2026-12-28');
      expect(await h.charges()).toEqual([
        ['setup:deposit', '2026-12-28', 1000],
        ['prorated:2026-12-28', '2026-12-28', 238.71],
        ['setup:move-in-fee', '2026-12-28', 150],
      ]);
    }));

  it('leaves what is paid, or on its way, on the day it was due', () =>
    rolledBack(prisma, async (client) => {
      const h = await entered(client, '2026-12-01');
      // December's rent and the deposit.
      await h.pay(h.leaseId, '2850.00', '2026-12-22', 'PENDING');
      await h.move('2026-11-28');
      expect(await h.charges()).toEqual([
        ['setup:move-in-fee', '2026-11-28', 150],
        ['rent:2026-12', '2026-12-01', 1850],
        ['setup:deposit', '2026-12-01', 1000],
      ]);
    }));

  it('bills the first days as well when a start is put right that was wrong by months', () =>
    rolledBack(prisma, async (client) => {
      const h = await entered(client, '2026-12-01');
      await h.move('2026-09-16');
      // Nobody is billed for months gone by because of that.
      expect(await h.rent(h.leaseId)).toEqual(['2026-12-01']);
      expect(
        await client.charge.count({
          where: {
            leaseId: h.leaseId,
            dueDate: d('2026-09-16'),
            description: setupKey('deposit', h.leaseId),
          },
        }),
      ).toBe(1);
      await h.add('2026-09-16');
      expect((await h.charges()).filter(([key]) => /^(rent|prorated)/.test(String(key)))).toEqual([
        ['prorated:2026-09-16', '2026-09-16', 925],
        ['rent:2026-10', '2026-10-01', 1850],
        ['rent:2026-11', '2026-11-01', 1850],
        ['rent:2026-12', '2026-12-01', 1850],
      ]);
    }));
});
