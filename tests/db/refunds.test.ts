import type { PrismaClient } from '@prisma/client';
import { afterAll, describe, expect, it } from 'vitest';
import { connect } from '@/lib/db/connect';
import { refundPayment } from '@/lib/ledger';
import { addLateFees, setLateFees } from '@/lib/ledger/automatic-fees';
import { heldPaymentRef } from '@/lib/ledger/core';
import type { RefundInput } from '@/lib/ledger/payment-input';
import { fitRefunds } from '@/lib/ledger/refunds';
import { changeRefund, recordRefund, removeRefund } from '@/lib/ledger/refunds-by-hand';
import { ensureRentCharges } from '@/lib/ledger/store';
import { MockPaymentsProvider } from '@/lib/providers/mock';
import { idOf, now, openBooks } from './books';
import { byCheck, leave, now as january, send, year } from './deposit-landlord';
import { d } from './landlord';
import { rolledBack } from './rolled-back';
import { stayLandlord } from './stay-landlord';

/** Money that a manager gives back by check, in cash or by Zelle. */
describe.skipIf(process.env.RUN_DB_INTEGRATION !== '1')('refunds by hand (PostgreSQL)', () => {
  const prisma = connect();
  afterAll(() => prisma.$disconnect());

  const RENT = 185_000;
  const GONE = 'This payment has changed. Reload the page.';
  const refund: RefundInput = {
    amountCents: 20_000,
    refundedOn: d('2026-12-10'),
    paidWith: 'CHECK',
    checkNumber: '2051',
    note: 'Paid twice',
  };

  async function books(client: PrismaClient) {
    const b = await openBooks(client);
    const { organizationId, manager, options, lease } = b;
    /** What stands on the ledger, by amount: what is left first. */
    const rows = async () =>
      (
        await client.payment.findMany({
          where: { organizationId },
          orderBy: [{ status: 'asc' }, { amount: 'desc' }],
        })
      ).map(({ amount, status, refundedAt, refundedWith, refundNumber }) => [
        Number(amount),
        status,
        ...(status === 'REFUNDED'
          ? [
              refundedAt?.toISOString().slice(0, 16),
              [refundedWith, refundNumber].filter(Boolean).join(' '),
            ]
          : []),
      ]);
    const give = (paymentId: string, change: Partial<RefundInput> = {}, key = 'back-1') =>
      recordRefund(organizationId, { paymentId, key }, { ...refund, ...change }, options);
    const fix = (refundId: string, change: Partial<RefundInput> = {}) =>
      changeRefund(manager, refundId, { ...refund, ...change }, options);
    const undo = (refundId: string) => removeRefund(manager, refundId, options);
    /** The row of a refund that is a part of its payment. */
    const part = async (paymentId: string) =>
      client.payment.findFirstOrThrow({
        where: { providerReference: { startsWith: `refund:${paymentId}:` } },
      });
    const online = (change: object = {}) =>
      client.payment.create({
        data: {
          organizationId,
          leaseId: lease.id,
          amount: '1850',
          cardFee: '53.65',
          status: 'SUCCEEDED',
          providerReference: `pi_${lease.id}`,
          paidAt: new Date('2026-12-04T02:30:00Z'),
          ...change,
        },
      });
    return { ...b, rows, give, fix, undo, part, online };
  }

  it('are kept with their day and way, a part at a time', async () => {
    await rolledBack(prisma, async (client) => {
      const { record, give, rows, owes, events, part, organizationId } = await books(client);
      const id = idOf(await record());
      expect(await owes()).toBe(RENT);
      expect(await give(id)).toEqual({ duplicate: false });
      // Sent twice, the first one is there.
      expect(await give(id)).toEqual({ duplicate: true });
      expect(await rows()).toEqual([
        [1650, 'SUCCEEDED'],
        [200, 'REFUNDED', '2026-12-10T23:59', 'CHECK 2051'],
      ]);
      expect(await part(id)).toMatchObject({
        organizationId,
        paidAt: new Date('2026-12-10T23:59:59.999Z'),
        refundNote: 'Paid twice',
        // How it had come in stays with what is left.
        paidWith: null,
        note: null,
      });
      expect(await client.payment.findUnique({ where: { id } })).toMatchObject({
        paidWith: 'CHECK',
        checkNumber: '1042',
        note: 'Dropped off',
        refundedAt: null,
        refundedWith: null,
      });
      expect(await owes()).toBe(RENT + 20_000);

      // The rest goes back today, and so at this hour.
      const rest = { amountCents: 165_000, refundedOn: d('2026-12-22'), checkNumber: null };
      await give(id, { ...rest, paidWith: 'ZELLE' }, 'back-2');
      expect(await give(id, { ...rest, paidWith: 'ZELLE' }, 'back-2')).toEqual({ duplicate: true });
      expect(await rows()).toEqual([
        [1650, 'REFUNDED', '2026-12-22T15:00', 'ZELLE'],
        [200, 'REFUNDED', '2026-12-10T23:59', 'CHECK 2051'],
      ]);
      expect(await owes()).toBe(2 * RENT);
      await expect(give(id, {}, 'back-3')).rejects.toThrow('This payment was refunded already.');
      expect(await events()).toEqual([]);
    });
  });

  it('can’t be more than is left, nor from before the money came', async () => {
    await rolledBack(prisma, async (client) => {
      const { record, give, rows, online, lease, organizationId } = await books(client);
      const stranger = await books(client);
      const id = idOf(await record());
      await expect(give(id, { amountCents: RENT + 1 })).rejects.toMatchObject({
        message: 'There is only $1,850.00 of it left.',
        field: 'amount',
      });
      await expect(give(id, { refundedOn: d('2026-12-02') })).rejects.toMatchObject({
        message: 'This is before the payment came in.',
        field: 'date',
      });
      // The same day is fine, and never earlier than the payment itself.
      await client.payment.update({
        where: { id },
        data: { paidAt: new Date('2026-12-22T14:59:00Z') },
      });
      await give(id, { refundedOn: d('2026-12-22') });
      expect(await rows()).toContainEqual([200, 'REFUNDED', '2026-12-22T15:00', 'CHECK 2051']);
      await expect(give(id, { amountCents: 165_001 }, 'back-2')).rejects.toThrow('$1,650.00');

      // Where the landlord lives, it was still the evening before.
      const card = await online();
      await expect(give(card.id, { refundedOn: d('2026-12-02') })).rejects.toThrow('before');
      await give(card.id, { refundedOn: d('2026-12-03') });
      expect(await rows()).toContainEqual([200, 'REFUNDED', '2026-12-04T02:30', 'CHECK 2051']);

      const waits = await online({ status: 'PENDING', providerReference: 'pi_waits' });
      const settled = await client.payment.create({
        data: {
          ...{ organizationId, leaseId: lease.id, amount: '900', status: 'REFUNDED' },
          providerReference: `deposit:${id}:return`,
        },
      });
      const theirs = idOf(await stranger.record());
      const back = await client.payment.findFirstOrThrow({
        where: { providerReference: `refund:${id}:back-1` },
      });
      for (const one of [waits.id, back.id, theirs, 'nowhere'])
        await expect(give(one, {}, 'back-3')).rejects.toThrow(GONE);
      await expect(give(settled.id, {}, 'back-3')).rejects.toThrow('refunded already');
      expect(await stranger.rows()).toEqual([[1850, 'SUCCEEDED']]);
    });
  });

  it('are put right, whether it was a part or all of it', async () => {
    await rolledBack(prisma, async (client) => {
      const { record, give, fix, rows, part, events, owes } = await books(client);
      const id = idOf(await record());
      await give(id);
      const { id: first } = await part(id);
      // A note is nobody else's business, and the same day keeps its time.
      await client.payment.update({
        where: { id: first },
        data: { refundedAt: new Date('2026-12-10T17:45:00Z') },
      });
      await fix(first, { note: null });
      expect(await events()).toEqual([]);
      expect(await part(id)).toMatchObject({
        id: first,
        refundNote: null,
        refundedAt: new Date('2026-12-10T17:45:00Z'),
        paidAt: new Date('2026-12-10T17:45:00Z'),
      });

      await fix(first, {
        amountCents: 25_000,
        refundedOn: d('2026-12-11'),
        paidWith: 'CASH',
        checkNumber: null,
      });
      expect(await rows()).toEqual([
        [1600, 'SUCCEEDED'],
        [250, 'REFUNDED', '2026-12-11T23:59', 'CASH'],
      ]);
      await expect(fix(first, { amountCents: RENT + 1 })).rejects.toMatchObject({
        message: 'There is only $1,850.00 of it left.',
        field: 'amount',
      });
      await expect(fix(first, { refundedOn: d('2026-12-02') })).rejects.toThrow('before');

      // It was all of it, so the payment itself says so from now on.
      await fix(first, { amountCents: RENT });
      expect(await rows()).toEqual([[1850, 'REFUNDED', '2026-12-10T23:59', 'CHECK 2051']]);
      expect(await owes()).toBe(2 * RENT);
      await expect(fix(first)).rejects.toThrow(GONE);
      // And then it wasn't.
      await fix(id, { amountCents: 5_000 });
      expect(await rows()).toEqual([
        [1800, 'SUCCEEDED'],
        [50, 'REFUNDED', '2026-12-10T23:59', 'CHECK 2051'],
      ]);
      expect(await client.payment.findUnique({ where: { id } })).toMatchObject({
        refundedAt: null,
        refundedWith: null,
        refundNumber: null,
        refundNote: null,
      });
      expect((await part(id)).refundNote).toBe('Paid twice');
      const [a, b, c] = [
        '$200.00 · Check 2051 · Dec 10, 2026',
        '$250.00 · Cash · Dec 11, 2026',
        '$1,850.00 · Check 2051 · Dec 10, 2026',
      ];
      expect(await events()).toEqual(
        [
          `Refund changed: ${a} → ${b}`,
          `Refund changed: ${b} → ${c}`,
          `Refund changed: ${c} → $50.00 · Check 2051 · Dec 10, 2026`,
        ].map((message) => ['Jordan Mills', message]),
      );
    });
  });

  it('are taken off, and the money is there again', async () => {
    await rolledBack(prisma, async (client) => {
      const { record, give, undo, rows, part, events, owes } = await books(client);
      const id = idOf(await record());
      await give(id);
      await give(id, { amountCents: 165_000, paidWith: 'ZELLE', checkNumber: null }, 'back-2');
      // The second one was all that was left, so it stands on the payment.
      await undo(id);
      expect(await rows()).toEqual([
        [1650, 'SUCCEEDED'],
        [200, 'REFUNDED', '2026-12-10T23:59', 'CHECK 2051'],
      ]);
      await undo((await part(id)).id);
      expect(await rows()).toEqual([[1850, 'SUCCEEDED']]);
      expect(await owes()).toBe(RENT);
      await expect(undo(id)).rejects.toThrow(GONE);
      expect(await events()).toEqual([
        ['Jordan Mills', 'Refund removed: $1,650.00 · Zelle · Dec 10, 2026'],
        ['Jordan Mills', 'Refund removed: $200.00 · Check 2051 · Dec 10, 2026'],
      ]);
    });
  });

  it('take their late fee back where the rent had been there in time', async () => {
    await rolledBack(prisma, async (client) => {
      const { record, give, fix, undo, owes, lease, organizationId } = await books(client);
      await client.lease.update({ where: { id: lease.id }, data: { lateFee: '75' } });
      await client.charge.updateMany({
        where: { organizationId },
        data: { createdAt: d('2026-11-01') },
      });
      await setLateFees(organizationId, true, { client, now: d('2026-11-20') });
      await record({ paidAt: d('2026-11-03') }, 'november');
      const id = idOf(await record());
      const all = (day: string) => ({ amountCents: RENT, refundedOn: d(day) });
      const addFees = () => addLateFees(organizationId, { client, now: d('2026-12-12') });
      await give(id, all('2026-12-04'));
      expect(await addFees()).toBe(1);
      expect(await owes()).toBe(RENT + 7_500);
      // It went back later than that, and nobody is late because of a refund.
      await fix(id, all('2026-12-15'));
      expect(await owes()).toBe(RENT);
      await fix(id, all('2026-12-04'));
      expect(await addFees()).toBe(1);
      // Nothing went back at all.
      await undo(id);
      expect(await owes()).toBe(0);
    });
  });

  it('that nobody described can be put right as well', async () => {
    await rolledBack(prisma, async (client) => {
      const { record, fix, undo, rows, events, organizationId, lease } = await books(client);
      const id = idOf(await record());
      // From before the app asked how it went back, or when.
      await client.payment.update({ where: { id }, data: { status: 'REFUNDED' } });
      await fix(id, { amountCents: RENT });
      expect(await rows()).toEqual([[1850, 'REFUNDED', '2026-12-10T23:59', 'CHECK 2051']]);
      await undo(id);
      expect(await rows()).toEqual([[1850, 'SUCCEEDED']]);
      const old = await client.payment.create({
        data: {
          ...{ organizationId, leaseId: lease.id, amount: '40', status: 'REFUNDED' },
          providerReference: `refund:${id}:old`,
          refundedAt: d('2026-12-09'),
        },
      });
      await undo(old.id);
      expect(await rows()).toEqual([[1890, 'SUCCEEDED']]);
      expect(await events()).toEqual([
        ['Jordan Mills', 'Refund changed: $1,850.00 → $1,850.00 · Check 2051 · Dec 10, 2026'],
        ['Jordan Mills', 'Refund removed: $1,850.00 · Check 2051 · Dec 10, 2026'],
        ['Jordan Mills', 'Refund removed: $40.00 · Dec 9, 2026'],
      ]);
    });
  });

  it('of an online payment stay apart from what the provider gives back', async () => {
    await rolledBack(prisma, async (client) => {
      const { online, give, fix, undo, rows, part, organizationId } = await books(client);
      const { id } = await online();
      const provider = new MockPaymentsProvider();
      const asked: object[] = [];
      provider.refund = async ({ amountCents, feeCents }) => {
        asked.push({ amountCents, feeCents });
        return { id: `back-${asked.length}`, status: 'succeeded' };
      };
      const fees = async () =>
        (
          await client.payment.findMany({
            where: { organizationId },
            orderBy: [{ status: 'asc' }, { amount: 'desc' }],
          })
        ).map(({ cardFee }) => Number(cardFee));
      const tell = (refundedCents: number, feeCents = 0) =>
        client.$transaction((tx) => fitRefunds(tx, id, { refundedCents, feeCents }, now));

      await give(id, { amountCents: 50_000 });
      const { id: byHand } = await part(id);
      // Nobody gives a card's fee back by hand.
      expect(await fees()).toEqual([53.65, 0]);
      // The provider knows of nothing that went back.
      expect(await tell(0)).toBe(false);

      const back = (idempotencyKey: string, amountCents?: number) =>
        refundPayment(
          { organizationId, paymentId: id, idempotencyKey, amountCents },
          { client, provider, now },
        );
      expect(await back('its-1', 35_000)).toEqual({ refundedCents: 35_000, duplicate: false });
      expect(asked).toEqual([{ amountCents: 35_000 + 1_391, feeCents: 1_391 }]);
      expect(await rows()).toEqual([
        [1000, 'SUCCEEDED'],
        [500, 'REFUNDED', '2026-12-10T23:59', 'CHECK 2051'],
        [350, 'REFUNDED', '2026-12-22T15:00', ''],
      ]);
      expect(await fees()).toEqual([39.74, 0, 13.91]);
      expect(await tell(36_391, 1_391)).toBe(false);
      await expect(back('too-much', 100_001)).rejects.toMatchObject({
        message: 'There is only $1,000.00 of it left.',
        field: 'amount',
      });

      // The rest goes back the way it came, with the rest of the fee.
      expect(await back('its-2')).toEqual({ refundedCents: 100_000, duplicate: false });
      expect(asked[1]).toEqual({ amountCents: 100_000 + 3_974, feeCents: 3_974 });
      expect(await rows()).toEqual([
        [1000, 'REFUNDED', '2026-12-22T15:00', ''],
        [500, 'REFUNDED', '2026-12-10T23:59', 'CHECK 2051'],
        [350, 'REFUNDED', '2026-12-22T15:00', ''],
      ]);
      expect(await fees()).toEqual([39.74, 0, 13.91]);

      // What the provider gave back is what it says. Only the check is the manager's to change.
      const its = await client.payment.findFirstOrThrow({
        where: { providerReference: `refund:${id}:its-1` },
      });
      for (const one of [id, its.id]) {
        await expect(fix(one)).rejects.toThrow(GONE);
        await expect(undo(one)).rejects.toThrow(GONE);
      }
      await undo(byHand);
      expect(await rows()).toEqual([
        [500, 'SUCCEEDED'],
        [1000, 'REFUNDED', '2026-12-22T15:00', ''],
        [350, 'REFUNDED', '2026-12-22T15:00', ''],
      ]);
      expect(await fees()).toEqual([0, 39.74, 13.91]);
      // One of them comes back to the landlord: it is the one of that amount.
      expect(await tell(103_974, 3_974)).toBe(true);
      expect(await rows()).toEqual([
        [850, 'SUCCEEDED'],
        [1000, 'REFUNDED', '2026-12-22T15:00', ''],
      ]);
      expect(await fees()).toEqual([13.91, 39.74]);
    });
  });

  it('of what came in outside the app never go through the provider', async () => {
    await rolledBack(prisma, async (client) => {
      const { record, rows, organizationId } = await books(client);
      const paymentId = idOf(await record());
      const provider = new MockPaymentsProvider();
      await expect(
        refundPayment(
          { organizationId, paymentId, idempotencyKey: 'its' },
          { client, provider, now },
        ),
      ).rejects.toThrow('Payment was not made online');
      expect(await rows()).toEqual([[1850, 'SUCCEEDED']]);
    });
  });

  it('of a deposit from before the lease was entered never look like rent', async () => {
    await rolledBack(prisma, async (client) => {
      const { lease, organizationId, give, fix, rows, rent, part } = await books(client);
      const { id } = await client.payment.create({
        data: {
          ...{ organizationId, leaseId: lease.id, amount: '1500', status: 'SUCCEEDED' },
          providerReference: heldPaymentRef(lease.id),
          paidAt: d('2026-02-28'),
        },
      });
      await give(id, { amountCents: 50_000, refundedOn: d('2026-09-10') });
      await give(id, { amountCents: 50_000, refundedOn: d('2026-09-10') });
      expect((await part(id)).providerReference).toBe(`refund:${id}:back-1:held`);
      // All of it, and then only some of it again: that is a new row.
      await fix((await part(id)).id, { amountCents: 150_000, refundedOn: d('2026-09-10') });
      expect(await rows()).toEqual([[1500, 'REFUNDED', '2026-09-10T23:59', 'CHECK 2051']]);
      await fix(id, { amountCents: 40_000, refundedOn: d('2026-09-10') });
      expect((await part(id)).providerReference).toMatch(/^refund:.+:held$/);
      expect(await rows()).toEqual([
        [1100, 'SUCCEEDED'],
        [400, 'REFUNDED', '2026-09-10T23:59', 'CHECK 2051'],
      ]);
      await ensureRentCharges(organizationId, now, client);
      expect(await rent()).toEqual(['2026-11', '2026-12']);
    });
  });

  it('stay as a deposit statement counted with them', async () => {
    await rolledBack(prisma, async (client) => {
      const h = await stayLandlord(client, january);
      const lease = await year(h, client);
      const { id } = await client.payment.findFirstOrThrow({
        where: { leaseId: lease.id, paidAt: d('2026-11-01') },
      });
      const options = { client, now: january };
      const give = (key: string, day: string) =>
        recordRefund(
          h.organizationId,
          { paymentId: id, key },
          { ...refund, refundedOn: d(day) },
          options,
        );
      await give('before', '2026-12-10');
      await leave(h, client, lease.id);
      await send(h, client, lease.id, byCheck);
      const counted = await client.payment.findFirstOrThrow({
        where: { providerReference: `refund:${id}:before` },
      });
      const manager = { organizationId: h.organizationId, name: 'Jordan Mills' };
      await expect(removeRefund(manager, counted.id, options)).rejects.toThrow(
        'This is on the deposit statement. Reopen it to change this.',
      );
      await expect(
        changeRefund(manager, counted.id, { ...refund, amountCents: 1_000 }, options),
      ).rejects.toThrow('This is on the deposit statement. Reopen it to change this.');
      await expect(give('late', '2027-01-03')).rejects.toMatchObject({
        message: 'This is before the deposit statement. Reopen it to add this.',
        field: 'date',
      });
      // What goes back afterwards is something of its own.
      const after = { client, now: new Date(january.getTime() + 2 * 86_400_000) };
      const input = { ...refund, refundedOn: d('2027-01-06') };
      await recordRefund(h.organizationId, { paymentId: id, key: 'after' }, input, after);
      const later = await client.payment.findFirstOrThrow({
        where: { providerReference: `refund:${id}:after` },
      });
      await expect(
        changeRefund(manager, later.id, { ...input, refundedOn: d('2027-01-02') }, after),
      ).rejects.toMatchObject({ field: 'date' });
      await changeRefund(manager, later.id, { ...input, amountCents: 1_000 }, after);
      await removeRefund(manager, later.id, after);
    });
  });
});
