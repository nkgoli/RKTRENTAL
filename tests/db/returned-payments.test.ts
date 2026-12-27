import type { PrismaClient } from '@prisma/client';
import { afterAll, describe, expect, it } from 'vitest';
import { connect } from '@/lib/db/connect';
import { addLateFees, setLateFees } from '@/lib/ledger/automatic-fees';
import { changeCharge } from '@/lib/ledger/charges';
import { heldPaymentRef } from '@/lib/ledger/core';
import type { ReturnInput } from '@/lib/ledger/payment-input';
import { changeReceived, removeReceived } from '@/lib/ledger/received';
import { changeRefund, recordRefund } from '@/lib/ledger/refunds-by-hand';
import { markReturned, returnFeeOf, undoReturned } from '@/lib/ledger/returned';
import { check, idOf, openBooks } from './books';
import { leave, now as january, send, year } from './deposit-landlord';
import { d } from './landlord';
import { rolledBack } from './rolled-back';
import { stayLandlord } from './stay-landlord';

/** A check that bounced, or a transfer that was reversed, after a manager had written it down. */
describe.skipIf(process.env.RUN_DB_INTEGRATION !== '1')('returned payments (PostgreSQL)', () => {
  const prisma = connect();
  afterAll(() => prisma.$disconnect());

  const RENT = 185_000;
  const GONE = 'This payment has changed. Reload the page.';
  const CHECK = '$1,850.00 · Check 1042 · Dec 3, 2026';

  async function books(client: PrismaClient) {
    const b = await openBooks(client);
    const { organizationId, manager, options } = b;
    const bounce = (id: string, change: Partial<ReturnInput> = {}, at = options) =>
      markReturned(manager, id, { returnedOn: d('2026-12-09'), feeCents: 3_500, ...change }, at);
    const undo = (id: string) => undoReturned(manager, id, options);
    const payment = (id: string) => client.payment.findUniqueOrThrow({ where: { id } });
    /** The fees that were charged for payments that came back. */
    const fees = async () =>
      (
        await client.charge.findMany({
          where: { organizationId, returnedPaymentId: { not: null } },
        })
      ).map(({ amount, dueDate, description, kind, returnedPaymentId }) => ({
        cents: Number(amount) * 100,
        due: dueDate.toISOString().slice(0, 10),
        what: `${kind} ${description}`,
        of: returnedPaymentId,
      }));
    return { ...b, bounce, undo, payment, fees };
  }

  it('leave the rent open again, with the fee for it', async () => {
    await rolledBack(prisma, async (client) => {
      const { record, bounce, payment, fees, owes, events, lease } = await books(client);
      const id = idOf(await record());
      expect(await owes()).toBe(RENT);
      await bounce(id);
      expect(await payment(id)).toMatchObject({
        status: 'FAILED',
        failure: 'returned',
        returnedOn: d('2026-12-09'),
        // How and when it had come in stays.
        paidAt: d('2026-12-03'),
        checkNumber: '1042',
        note: 'Dropped off',
      });
      expect(await fees()).toEqual([
        { cents: 3_500, due: '2026-12-22', what: 'OTHER Returned payment fee', of: id },
      ]);
      expect(await owes()).toBe(2 * RENT + 3_500);
      expect(await events()).toEqual([
        [
          'Jordan Mills',
          `Payment marked as returned: ${CHECK} · Returned Dec 9, 2026 · $35.00 fee`,
        ],
      ]);

      // The day and the fee can be put right, and the fee stays due when it was.
      const later = { client, now: new Date('2026-12-30T15:00:00Z') };
      await bounce(id, {}, later);
      await bounce(id, { returnedOn: d('2026-12-08') }, later);
      await bounce(id, { returnedOn: d('2026-12-08'), feeCents: 5_000 }, later);
      expect(await fees()).toMatchObject([{ cents: 5_000, due: '2026-12-22' }]);
      await bounce(id, { feeCents: 0 }, later);
      expect(await fees()).toEqual([]);
      expect(await owes()).toBe(2 * RENT);
      await bounce(id, { feeCents: 2_500 }, later);
      expect(await fees()).toMatchObject([{ cents: 2_500, due: '2026-12-30' }]);
      expect((await events(lease.id)).slice(1).map(([, said]) => said)).toEqual([
        `Payment changed: ${CHECK} · Returned Dec 8, 2026`,
        `Payment changed: ${CHECK} · Returned Dec 8, 2026 · $35.00 → $50.00 fee`,
        `Payment changed: ${CHECK} · Returned Dec 9, 2026 · no fee`,
        `Payment changed: ${CHECK} · Returned Dec 9, 2026 · $25.00 fee`,
      ]);
    });
  });

  it('are there after all, and the fee is off again', async () => {
    await rolledBack(prisma, async (client) => {
      const { record, bounce, undo, payment, fees, owes, events } = await books(client);
      const id = idOf(await record());
      await expect(undo(id)).rejects.toThrow(GONE);
      await bounce(id);
      await undo(id);
      expect(await payment(id)).toMatchObject({
        status: 'SUCCEEDED',
        failure: null,
        returnedOn: null,
        paidAt: d('2026-12-03'),
      });
      expect(await fees()).toEqual([]);
      expect(await owes()).toBe(RENT);
      expect((await events()).at(-1)).toEqual([
        'Jordan Mills',
        `Payment marked as received: ${CHECK}`,
      ]);
    });
  });

  it('turn a month late, and back in time when they are there after all', async () => {
    await rolledBack(prisma, async (client) => {
      const h = await books(client);
      const { organizationId, record, bounce, undo, lease, owes } = h;
      await client.lease.update({ where: { id: lease.id }, data: { lateFee: '75' } });
      await client.charge.updateMany({
        where: { organizationId },
        data: { createdAt: d('2026-11-01') },
      });
      await setLateFees(organizationId, true, { client, now: d('2026-11-20') });
      await record({ paidAt: d('2026-11-03') }, 'november');
      const id = idOf(await record());
      const round = () => addLateFees(organizationId, { client, now: d('2026-12-12') });
      expect(await round()).toBe(0);
      await bounce(id, { feeCents: 0 });
      expect(await round()).toBe(1);
      expect(await owes()).toBe(RENT + 7_500);
      await undo(id);
      expect(await owes()).toBe(0);
    });
  });

  it('are only those that a manager wrote down and a bank can take back', async () => {
    await rolledBack(prisma, async (client) => {
      const { record, bounce, organizationId, lease, payment } = await books(client);
      const stranger = await books(client);
      const id = idOf(await record());
      const cash = idOf(await record({ paidWith: 'CASH', checkNumber: null }, 'cash'));
      const row = (providerReference: string, data: object = {}) =>
        client.payment.create({
          data: {
            ...{ organizationId, leaseId: lease.id, amount: '10', status: 'SUCCEEDED' },
            ...{ providerReference, paidAt: d('2026-12-02'), ...data },
          },
        });
      const others = [
        cash,
        (await row('pi_returned_test')).id,
        (await row(heldPaymentRef(lease.id))).id,
        (await row('manual:gone', { status: 'REFUNDED' })).id,
        idOf(await stranger.record()),
        'nowhere',
      ];
      for (const one of others) await expect(bounce(one)).rejects.toThrow(GONE);
      await expect(bounce(id, { returnedOn: d('2026-12-02') })).rejects.toMatchObject({
        message: 'This is before the payment came in.',
        field: 'date',
      });
      await bounce(id, { returnedOn: d('2026-12-03') });
      expect((await payment(id)).status).toBe('FAILED');
      expect((await payment(cash)).status).toBe('SUCCEEDED');
    });
  });

  it('take back what is left of them, and keep what had been refunded', async () => {
    await rolledBack(prisma, async (client) => {
      const { record, bounce, undo, payment, owes, events, manager, options } = await books(client);
      const { organizationId } = manager;
      const id = idOf(await record());
      const refund = {
        ...{ amountCents: 5_000, refundedOn: d('2026-12-05'), paidWith: 'CASH' as const },
        ...{ checkNumber: null, note: null },
      };
      await recordRefund(organizationId, { paymentId: id, key: 'back' }, refund, options);
      const part = await client.payment.findFirstOrThrow({
        where: { providerReference: `refund:${id}:back` },
      });
      await bounce(id, { feeCents: 0 });
      expect(Number((await payment(id)).amount)).toBe(1800);
      expect(await owes()).toBe(2 * RENT);
      expect((await events())[0][1]).toContain('$1,850.00 · Check 1042');
      await expect(changeRefund(manager, part.id, refund, options)).rejects.toThrow(
        'This payment was returned. Undo that first.',
      );
      await expect(
        recordRefund(organizationId, { paymentId: id, key: 'again' }, refund, options),
      ).rejects.toThrow(GONE);
      // What it had been can still be put right.
      const change = (amountCents: number) =>
        changeReceived(manager, id, { ...check, amountCents }, options);
      await expect(change(5_000)).rejects.toMatchObject({ field: 'amount' });
      await change(195_000);
      expect(await payment(id)).toMatchObject({ status: 'FAILED', returnedOn: d('2026-12-09') });
      expect(Number((await payment(id)).amount)).toBe(1900);
      await undo(id);
      expect(await owes()).toBe(2 * RENT - 190_000);
    });
  });

  it('go with their fee when they are taken off', async () => {
    await rolledBack(prisma, async (client) => {
      const { record, bounce, fees, owes, manager, options, organizationId } = await books(client);
      const id = idOf(await record());
      await bounce(id);
      await removeReceived(manager, id, options);
      expect(await fees()).toEqual([]);
      expect(await client.payment.count({ where: { organizationId } })).toBe(0);
      expect(await owes()).toBe(2 * RENT);
    });
  });

  it('leave a fee alone that was waived', async () => {
    await rolledBack(prisma, async (client) => {
      const { record, bounce, undo, fees, manager, organizationId } = await books(client);
      const id = idOf(await record());
      await bounce(id);
      const { id: chargeId } = await client.charge.findFirstOrThrow({
        where: { organizationId, returnedPaymentId: id },
      });
      await changeCharge(
        manager,
        chargeId,
        { was: 3_500, amountCents: 0, reason: 'First time' },
        { client },
      );
      await bounce(id, { returnedOn: d('2026-12-10'), feeCents: 0 });
      expect(await fees()).toMatchObject([{ cents: 0 }]);
      await undo(id);
      expect(await fees()).toEqual([]);
    });
  });

  it('cost what the lease says', async () => {
    await rolledBack(prisma, async (client) => {
      const { record, lease, organizationId } = await books(client);
      const stranger = await books(client);
      const id = idOf(await record());
      const fee = (org = organizationId) => returnFeeOf(org, id, client);
      expect(await fee()).toBe(0);
      const says = (returnedPaymentFee: string) => ({ flow: 2, returnedPaymentFee });
      await client.lease.update({
        where: { id: lease.id },
        data: { termsSnapshot: { wizard: says('25') } },
      });
      expect(await fee()).toBe(2_500);
      // The draft it was written with is the newer one.
      await client.leaseDraft.create({
        data: { leaseId: lease.id, organizationId, data: { draft: says('30.50'), renewId: null } },
      });
      expect(await fee()).toBe(3_050);
      expect(await fee(stranger.organizationId)).toBe(0);
      await client.leaseDraft.update({
        where: { leaseId: lease.id },
        data: { data: { draft: says(''), renewId: null } },
      });
      expect(await fee()).toBe(0);
    });
  });

  it('stay as they are once a deposit statement counted with them', async () => {
    await rolledBack(prisma, async (client) => {
      const h = await stayLandlord(client, january);
      const { organizationId } = h;
      const lease = await year(h, client);
      const { id } = await client.payment.findFirstOrThrow({
        where: { leaseId: lease.id, paidAt: d('2026-11-01') },
      });
      const reference = { providerReference: `manual:${lease.id}:november` };
      await client.payment.update({ where: { id }, data: { ...reference, paidWith: 'CHECK' } });
      await leave(h, client, lease.id);
      await send(h, client, lease.id);
      await expect(
        markReturned(
          { organizationId, name: 'Jordan Mills' },
          id,
          { returnedOn: d('2027-01-03'), feeCents: 0 },
          { client, now: january },
        ),
      ).rejects.toThrow('This is on the deposit statement. Reopen it to change this.');
    });
  });
});
