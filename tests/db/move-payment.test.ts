import type { PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { connect } from '@/lib/db/connect';
import { addLateFees, setLateFees } from '@/lib/ledger/automatic-fees';
import { heldPaymentRef } from '@/lib/ledger/core';
import { leasesToMoveTo, movePayment } from '@/lib/ledger/moved';
import { recordRefund } from '@/lib/ledger/refunds-by-hand';
import { markReturned } from '@/lib/ledger/returned';
import { lockLedger, ONE_AT_A_TIME } from '@/lib/ledger/store';
import { idOf, now, openBooks } from './books';
import { leave, now as january, send, year } from './deposit-landlord';
import { d } from './landlord';
import { rolledBack } from './rolled-back';
import { stayLandlord } from './stay-landlord';

const refund = {
  ...{ amountCents: 5_000, refundedOn: d('2026-12-05'), paidWith: 'CASH' as const },
  ...{ checkNumber: null, note: null },
};

/** A payment that was written down on the wrong lease. */
describe.skipIf(process.env.RUN_DB_INTEGRATION !== '1')('moving a payment (PostgreSQL)', () => {
  const prisma = connect();
  afterAll(() => prisma.$disconnect());

  const RENT = 185_000;
  const GONE = 'This payment has changed. Reload the page.';

  /** Dana's books, and Omar next door with the same two months on his ledger. */
  async function books(client: PrismaClient) {
    const b = await openBooks(client);
    const next = await b.let_('5', 'Omar Next');
    for (const month of ['2026-11', '2026-12']) await b.charge(next.id, month);
    const move = (id: string, leaseId = next.id, addsFrom?: string) =>
      movePayment(b.manager, id, { leaseId, addsFrom }, b.options);
    const payment = (id: string) => client.payment.findUniqueOrThrow({ where: { id } });
    return { ...b, next, move, payment };
  }

  it('takes it off one lease and puts it on the other, and both say so', async () => {
    await rolledBack(prisma, async (client) => {
      const { record, move, payment, owes, events, lease, next } = await books(client);
      const id = idOf(await record());
      await client.payment.update({ where: { id }, data: { createdAt: d('2026-12-04') } });
      expect([await owes(), await owes(next.id)]).toEqual([RENT, 2 * RENT]);
      expect(await move(id)).toEqual({ moved: true });
      expect([await owes(), await owes(next.id)]).toEqual([2 * RENT, RENT]);
      expect(await payment(id)).toMatchObject({
        leaseId: next.id,
        providerReference: `manual:${next.id}:key-1`,
        paidAt: d('2026-12-03'),
        // It is new on this lease.
        createdAt: now,
        ...{ paidWith: 'CHECK', checkNumber: '1042', note: 'Dropped off' },
      });
      const what = '$1,850.00 · Check 1042 · Dec 3, 2026';
      expect(await events(lease.id)).toEqual([
        ['Jordan Mills', `Payment moved to Omar Next · Maple Court · Unit 5: ${what}`],
      ]);
      expect(await events(next.id)).toEqual([
        ['Jordan Mills', `Payment moved from Dana Ortiz · Maple Court · Unit 4B: ${what}`],
      ]);
      // And back again.
      await move(id, lease.id);
      expect([await owes(), await owes(next.id)]).toEqual([RENT, 2 * RENT]);
    });
  });

  it('takes along what went back of it, and the fee for its return', async () => {
    await rolledBack(prisma, async (client) => {
      const { record, move, owes, events, next, manager, options } = await books(client);
      const { organizationId } = manager;
      const id = idOf(await record());
      await recordRefund(organizationId, { paymentId: id, key: 'back' }, refund, options);
      await markReturned(manager, id, { returnedOn: d('2026-12-09'), feeCents: 3_500 }, options);
      await move(id);
      expect([await owes(), await owes(next.id)]).toEqual([2 * RENT, 2 * RENT + 3_500]);
      expect(await client.payment.count({ where: { organizationId, leaseId: next.id } })).toBe(2);
      expect((await events(next.id))[0][1]).toContain(': $1,850.00 · Check 1042');
    });
  });

  it('keeps apart what both leases call the same', async () => {
    await rolledBack(prisma, async (client) => {
      const { record, move, payment, next } = await books(client);
      const [mine, other] = [await record({}, '2026-12'), await record({}, '2026-12', next.id)];
      await move(idOf(mine));
      const { providerReference } = await payment(idOf(mine));
      expect(providerReference).toMatch(new RegExp(`^manual:${next.id}:[0-9a-f-]{36}$`));
      expect((await payment(idOf(other))).providerReference).toBe(`manual:${next.id}:2026-12`);
    });
  });

  it('asks first where it adds rent', async () => {
    await rolledBack(prisma, async (client) => {
      const { record, move, payment, lease, next } = await books(client);
      const id = idOf(await record({ paidAt: d('2026-10-02'), addsFrom: '2026-10' }));
      const adds = { from: '2026-10', until: '2026-10', cents: RENT };
      expect(await move(id)).toEqual({ adds });
      expect(await move(id, next.id, '2026-09')).toEqual({ adds });
      expect((await payment(id)).leaseId).toBe(lease.id);
      expect(await move(id, next.id, '2026-10')).toEqual({ moved: true });
      expect((await payment(id)).leaseId).toBe(next.id);
    });
  });

  it('is only for what was written down, and only to a lease of this landlord', async () => {
    await rolledBack(prisma, async (client) => {
      const { record, move, payment, let_, lease, organizationId } = await books(client);
      const stranger = await books(client);
      const id = idOf(await record());
      const draft = await let_('6', 'Drew Draft', { status: 'DRAFT' });
      for (const to of ['', 'nowhere', draft.id, stranger.lease.id])
        await expect(move(id, to)).rejects.toMatchObject({
          message: 'Choose a lease.',
          field: 'leaseId',
        });
      await expect(move(id, lease.id)).rejects.toMatchObject({
        message: 'Choose another lease.',
        field: 'leaseId',
      });
      const row = (providerReference: string) =>
        client.payment.create({
          data: {
            ...{ organizationId, leaseId: lease.id, amount: '10', status: 'SUCCEEDED' },
            ...{ providerReference, paidAt: d('2026-12-02') },
          },
        });
      const theirs = idOf(await stranger.record());
      const [online, held] = [await row('pi_moved_test'), await row(heldPaymentRef(lease.id))];
      for (const one of [online.id, held.id, theirs, 'nowhere'])
        await expect(move(one)).rejects.toThrow(GONE);
      expect((await payment(theirs)).leaseId).toBe(stranger.lease.id);
      // The lease before the one it is for is over by then.
      const over = await let_('7', 'Olga Over', { status: 'ENDED', endDate: d('2026-11-30') });
      expect(await move(id, over.id)).toEqual({ moved: true });
    });
  });

  it('offers every other lease of this landlord that has begun', async () => {
    await rolledBack(prisma, async (client) => {
      const { record, let_, lease, next, organizationId, options } = await books(client);
      const stranger = await books(client);
      const id = idOf(await record());
      await let_('6', 'Drew Draft', { status: 'DRAFT' });
      const over = await let_('7', 'Olga Over', { status: 'ENDED', endDate: d('2026-11-30') });
      const choices = (paymentId: string) => leasesToMoveTo(organizationId, paymentId, options);
      expect(await choices(id)).toEqual([
        { id: next.id, label: 'Omar Next · Maple Court · Unit 5', active: true },
        {
          id: over.id,
          label: 'Olga Over · Maple Court · Unit 7 · Mar 2026 – Nov 2026',
          active: false,
        },
      ]);
      const { id: online } = await client.payment.create({
        data: {
          ...{ organizationId, leaseId: lease.id, amount: '10', status: 'SUCCEEDED' },
          ...{ providerReference: 'pi_stays', paidAt: d('2026-12-02') },
        },
      });
      for (const one of [online, idOf(await stranger.record()), 'nowhere'])
        expect(await choices(one)).toBeNull();
    });
  });

  it('takes a late fee back where the rent was in time after all', async () => {
    await rolledBack(prisma, async (client) => {
      const { record, move, owes, next, organizationId } = await books(client);
      await client.lease.update({ where: { id: next.id }, data: { lateFee: '75' } });
      const mine = { organizationId };
      await client.charge.updateMany({ where: mine, data: { createdAt: d('2026-11-01') } });
      await setLateFees(organizationId, true, { client, now: d('2026-11-20') });
      const id = idOf(await record());
      await record({ paidAt: d('2026-11-03') }, 'november', next.id);
      expect(await addLateFees(organizationId, { client, now: d('2026-12-12') })).toBe(1);
      expect(await owes(next.id)).toBe(RENT + 7_500);
      await move(id);
      expect(await owes(next.id)).toBe(0);
    });
  });

  it('leaves alone what a deposit statement counted with', async () => {
    await rolledBack(prisma, async (client) => {
      const h = await stayLandlord(client, january);
      const { organizationId } = h;
      const manager = { organizationId, name: 'Jordan Mills' };
      const options = { client, now: january };
      const lease = await year(h, client);
      const paid = await client.payment.findFirstOrThrow({
        where: { leaseId: lease.id, paidAt: d('2026-11-01') },
      });
      await client.payment.update({
        where: { id: paid.id },
        data: { providerReference: `manual:${lease.id}:november` },
      });
      const other = await h.lease({ startDate: d('2026-11-01'), endDate: d('2027-10-31') });
      const mine = await client.payment.create({
        data: {
          ...{ organizationId, leaseId: other.id, amount: '1850', status: 'SUCCEEDED' },
          ...{ providerReference: `manual:${other.id}:december`, paidAt: d('2026-12-01') },
        },
      });
      await leave(h, client, lease.id);
      await send(h, client, lease.id);
      const move = (id: string, leaseId: string) =>
        movePayment(manager, id, { leaseId, addsFrom: '2026-11' }, options);
      await expect(move(paid.id, other.id)).rejects.toThrow(
        'This is on the deposit statement. Reopen it to change this.',
      );
      await recordRefund(organizationId, { paymentId: mine.id, key: 'back' }, refund, options);
      await expect(move(mine.id, lease.id)).rejects.toMatchObject({ field: 'leaseId' });
      await client.payment.deleteMany({
        where: { providerReference: { startsWith: `refund:${mine.id}:` } },
      });
      // Without that, it is a new payment there.
      expect(await move(mine.id, lease.id)).toEqual({ moved: true });
    });
  });
});

/** Two people at the same payment: each of them sees what the other one did. */
describe.skipIf(process.env.RUN_DB_INTEGRATION !== '1')('two managers at once', () => {
  const client = connect();
  const organizations: string[] = [];
  afterAll(async () => {
    for (const organizationId of organizations) {
      await client.payment.deleteMany({ where: { organizationId } });
      await client.organization.delete({ where: { id: organizationId } });
    }
    await client.$disconnect();
  });

  it('start over where it has moved to another lease meanwhile', async () => {
    const { organizationId, options, record, let_, lease } = await openBooks(client);
    organizations.push(organizationId);
    const next = await let_('5', 'Omar Next');
    const id = idOf(await record());
    const give = () => recordRefund(organizationId, { paymentId: id, key: 'a' }, refund, options);
    let answer: Promise<unknown> | undefined;
    await client.$transaction(async (tx) => {
      await lockLedger(tx, organizationId, lease.id);
      answer = give().catch((error: unknown) => error);
      // They wait for the ledger of the lease that the payment is on.
      await vi.waitFor(async () => {
        const [{ waiting }] = await client.$queryRaw<[{ waiting: number }]>`
          SELECT count(*)::int AS "waiting" FROM pg_locks
          WHERE "locktype" = 'advisory' AND NOT "granted" AND "objid"::bigint =
            (hashtext(${`ledger:${organizationId}`})::bigint & 4294967295)`;
        expect(waiting).toBe(1);
      });
      await tx.payment.update({ where: { id }, data: { leaseId: next.id } });
    }, ONE_AT_A_TIME);
    expect(await answer).toMatchObject({ message: expect.stringMatching(/has changed/) });
    expect(await give()).toEqual({ duplicate: false });
    const where = { organizationId, leaseId: next.id };
    expect(await client.payment.count({ where })).toBe(2);
  });

  it('never give back more than there is, nor lose it on the way', async () => {
    const b = await openBooks(client);
    const { organizationId, manager, options, record } = b;
    organizations.push(organizationId);
    const next = await b.let_('5', 'Omar Next');
    for (const month of ['2026-11', '2026-12']) await b.charge(next.id, month);
    const id = idOf(await record());
    const give = (amountCents: number) =>
      recordRefund(
        organizationId,
        { paymentId: id, key: randomUUID() },
        { ...refund, amountCents, refundedOn: d('2026-12-22') },
        options,
      );
    const done = await Promise.allSettled([
      give(100_000),
      movePayment(manager, id, { leaseId: next.id }, options),
      give(100_000),
    ]);
    // Whoever comes too late is told so, and can do it again.
    expect(done.filter(({ status }) => status === 'fulfilled').length).toBeGreaterThan(0);
    const rows = await client.payment.findMany({ where: { organizationId } });
    expect(rows.reduce((sum, { amount }) => sum + Number(amount), 0)).toBe(1850);
    expect(new Set(rows.map(({ leaseId }) => leaseId)).size).toBe(1);
    expect(rows.filter(({ status }) => status === 'REFUNDED').length).toBeLessThan(2);
  });
});
