import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { connect } from '@/lib/db/connect';
import { applyPaymentWebhook } from '@/lib/ledger';
import { addLateFees, setLateFees } from '@/lib/ledger/automatic-fees';
import { recordRefund, removeRefund } from '@/lib/ledger/refunds-by-hand';
import { askAboutPayments, settleUnanswered } from '@/lib/ledger/unanswered';
import { toAskFor } from '@/lib/payments/online';
import { MockPaymentsProvider } from '@/lib/providers/mock';
import type { PaymentAnswer, PaymentsProvider } from '@/lib/providers/types';
import { loadTenantPayView } from '@/lib/tenant-pay';
import { leave, now as january, send, year } from './deposit-landlord';
import { createLandlord, d } from './landlord';
import { notesOn } from './notes';
import { rolledBack } from './rolled-back';
import { stayLandlord } from './stay-landlord';

/** Knows how these payments ended, and none of the others. */
class Bank extends MockPaymentsProvider {
  readonly asked: string[] = [];
  constructor(private readonly outcomes: Record<string, PaymentAnswer['status'] | Error> = {}) {
    super();
  }
  async paymentStatus({ id }: { id: string }): Promise<PaymentAnswer | null> {
    this.asked.push(id);
    const status = this.outcomes[id];
    if (status instanceof Error) throw status;
    if (!status) return null;
    return status === 'failed' ? { id, status, failure: 'money' } : { id, status };
  }
}

/** Rent is never stuck behind a bank payment whose answer got lost. */
describe.skipIf(process.env.RUN_DB_INTEGRATION !== '1')('bank payments (PostgreSQL)', () => {
  const client = connect();
  const now = new Date('2026-12-20T15:00:00Z');
  const RENT = 185_000;
  const landlords: string[] = [];
  let landlord: Awaited<ReturnType<typeof createLandlord>>;

  const newLandlord = async () => {
    const created = await createLandlord(client, now);
    landlords.push(created.organizationId);
    return created;
  };
  beforeAll(async () => {
    landlord = await newLandlord();
  });
  afterAll(async () => {
    await client.organization.deleteMany({ where: { id: { in: landlords } } });
    await client.$disconnect();
  });

  /** December's rent, sent from a bank so many days ago. */
  async function sent(daysAgo: number, { by = landlord } = {}) {
    const { organizationId } = by;
    const { id: leaseId, tenantId } = await by.lease({
      startDate: d('2026-12-01'),
      endDate: d('2027-11-30'),
    });
    await by.post();
    const reference = `pi_${randomUUID()}`;
    const { id } = await client.payment.create({
      data: {
        organizationId,
        leaseId,
        amount: '1850.00',
        status: 'PENDING',
        providerReference: reference,
        createdAt: new Date(now.getTime() - daysAgo * 86_400_000),
      },
    });
    const stored = () => client.payment.findUniqueOrThrow({ where: { id } });
    /** What their Pay page asks for. */
    const due = async () =>
      (await loadTenantPayView(organizationId, tenantId, now, client))!.amountDue.totalDueCents;
    const notes = async () =>
      (await notesOn(client, { leaseId })).map(({ actorName, message }) => [actorName, message]);
    return { id, organizationId, reference, stored, due, notes };
  }
  const manager = { organizationId: '', name: 'Jordan Mills' };
  const settle = (
    { id, organizationId }: { id: string; organizationId: string },
    received: boolean,
    provider = new Bank(),
  ) => settleUnanswered({ ...manager, organizationId }, id, received, { client, now, provider });

  it('are asked about once a bank can have answered', async () => {
    const [paid, returned, waits, unknown] = [
      await sent(3),
      await sent(4),
      await sent(3),
      await sent(9),
    ];
    const fresh = await sent(1);
    const bank = new Bank({
      [paid.reference]: 'succeeded',
      [returned.reference]: 'failed',
      [waits.reference]: 'pending',
      [fresh.reference]: 'succeeded',
    });
    expect(await askAboutPayments({ client, now, provider: bank })).toBe(2);
    expect(await paid.stored()).toMatchObject({ status: 'SUCCEEDED', paidAt: now });
    expect(await returned.stored()).toMatchObject({
      status: 'FAILED',
      failure: 'money',
      paidAt: null,
    });
    expect(await returned.due()).toBe(RENT);
    for (const same of [waits, unknown, fresh])
      expect(await same.stored()).toMatchObject({ status: 'PENDING', paidAt: null });
    expect(bank.asked).not.toContain(fresh.reference);
    // Those that are settled are not asked about again.
    expect(await askAboutPayments({ client, now, provider: bank })).toBe(0);
    expect(bank.asked.filter((id) => id === paid.reference)).toHaveLength(1);
  });

  it('of one landlord don’t wait for the bank of another', async () => {
    const [stuck, fine] = [await sent(3), await sent(2, { by: await newLandlord() })];
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    const bank = new Bank({
      [stuck.reference]: new Error('Connection lost'),
      [fine.reference]: 'succeeded',
    });
    expect(await askAboutPayments({ client, now, provider: bank })).toBe(1);
    expect((await stuck.stored()).status).toBe('PENDING');
    expect((await fine.stored()).status).toBe('SUCCEEDED');
    expect(quiet).toHaveBeenCalledOnce();
    quiet.mockRestore();
  });

  it('are settled by a manager when nobody knows how they ended', async () => {
    const [arrived, lost] = [await sent(8), await sent(7)];
    expect(await lost.due()).toBe(0);
    expect(await settle(arrived, true)).toEqual({ received: true, byBank: false });
    expect(await arrived.stored()).toMatchObject({ status: 'SUCCEEDED', paidAt: now });
    expect(await arrived.notes()).toEqual([
      ['Jordan Mills', 'Payment marked as received: $1,850.00 · Online payment · Dec 12, 2026'],
    ]);
    expect(await settle(lost, false)).toEqual({ received: false, byBank: false });
    expect(await lost.stored()).toMatchObject({ status: 'FAILED', paidAt: null });
    expect(await lost.notes()).toEqual([
      ['Jordan Mills', 'Payment marked as not received: $1,850.00 · Online payment · Dec 13, 2026'],
    ]);
    // The rent can be paid again, and what arrives after all still counts.
    expect(await lost.due()).toBe(RENT);
    await applyPaymentWebhook(
      { provider: 'mock', organizationId: lost.organizationId, eventType: 'payment.succeeded' },
      JSON.stringify({ data: { providerReference: lost.reference } }),
      client,
    );
    expect((await lost.stored()).status).toBe('SUCCEEDED');
  });

  it('end the way the bank says, whatever the manager thought', async () => {
    const [paid, returned] = [await sent(8), await sent(8)];
    const bank = new Bank({ [paid.reference]: 'succeeded', [returned.reference]: 'failed' });
    expect(await settle(paid, false, bank)).toEqual({ received: true, byBank: true });
    expect(await settle(returned, true, bank)).toEqual({ received: false, byBank: true });
    expect((await paid.stored()).status).toBe('SUCCEEDED');
    expect((await returned.stored()).status).toBe('FAILED');
    expect(await paid.notes()).toEqual([]);
  });

  it('stay as they are while the bank works on them, or can’t be asked', async () => {
    const [waits, unreachable, early, theirs] = [
      await sent(8),
      await sent(8),
      await sent(6),
      await sent(8),
    ];
    const bank = new Bank({
      [waits.reference]: 'pending',
      [unreachable.reference]: new Error('Connection lost'),
    });
    await expect(settle(waits, false, bank)).rejects.toThrow('The bank is still working on this');
    await expect(settle(unreachable, true, bank)).rejects.toThrow('The bank can’t be reached');
    await expect(settle(early, true, bank)).rejects.toThrow('settled already');
    const { organizationId } = await newLandlord();
    await expect(settle({ ...theirs, organizationId }, true, bank)).rejects.toThrow(
      'settled already',
    );
    expect(bank.asked).not.toContain(theirs.reference);
    for (const payment of [waits, unreachable, early, theirs])
      expect((await payment.stored()).status).toBe('PENDING');
    // Nor is one decided twice.
    await settle(theirs, true);
    await expect(settle(theirs, true)).rejects.toThrow('settled already');
    expect((await theirs.stored()).status).toBe('SUCCEEDED');
  });

  it('can be answered the other way, until the bank says something', async () => {
    const [first, second] = [await sent(8), await sent(8)];
    await settle(first, true);
    expect(await first.stored()).toMatchObject({ status: 'SUCCEEDED', answeredByHand: true });
    expect(await settle(first, false)).toEqual({ received: false, byBank: false });
    expect(await first.stored()).toMatchObject({ status: 'FAILED', answeredByHand: true });
    // While the bank still works on it, the manager knows more.
    const slow = new Bank({ [first.reference]: 'pending' });
    expect(await settle(first, true, slow)).toEqual({ received: true, byBank: false });
    expect(await first.stored()).toMatchObject({ status: 'SUCCEEDED', paidAt: now });
    // Once it was there, it has the day on which it was.
    expect(await first.notes()).toEqual(
      ['received', 'not received', 'received'].map((outcome, index) => [
        'Jordan Mills',
        `Payment marked as ${outcome}: $1,850.00 · Online payment · Dec ${index ? 20 : 12}, 2026`,
      ]),
    );

    // What went back of it comes off first.
    const refund = {
      ...{ amountCents: 1_000, refundedOn: d('2026-12-20'), paidWith: 'CASH' as const },
      ...{ checkNumber: null, note: null },
    };
    const { organizationId, id: paymentId } = first;
    await recordRefund(organizationId, { paymentId, key: 'back' }, refund, { client, now });
    await expect(settle(first, false)).rejects.toThrow(
      'Some of it was refunded. Remove the refund first.',
    );
    const { id: refundId } = await client.payment.findFirstOrThrow({
      where: { providerReference: `refund:${paymentId}:back` },
    });
    await removeRefund({ ...manager, organizationId }, refundId, { client });

    // What the bank says is the end of it.
    const bank = new Bank({ [first.reference]: 'failed', [second.reference]: 'succeeded' });
    expect(await settle(first, false, bank)).toEqual({ received: false, byBank: true });
    expect(await first.stored()).toMatchObject({
      ...{ status: 'FAILED', failure: 'money', answeredByHand: false },
    });
    await settle(second, false);
    expect(await settle(second, true, bank)).toEqual({ received: true, byBank: true });
    for (const payment of [first, second])
      for (const received of [true, false])
        await expect(settle(payment, received)).rejects.toThrow('settled already');
    const { organizationId: other } = await newLandlord();
    const third = await sent(8);
    await settle(third, true);
    await expect(settle({ ...third, organizationId: other }, false)).rejects.toThrow(
      'settled already',
    );
  });

  it('take their late fee back once they are said to have arrived', async () => {
    const by = await newLandlord();
    const { organizationId } = by;
    const payment = await sent(16, { by });
    await client.charge.updateMany({
      where: { organizationId },
      data: { createdAt: d('2026-12-01') },
    });
    await setLateFees(organizationId, true, { client, now: d('2026-12-02') });
    const fees = () => client.charge.count({ where: { organizationId, kind: 'LATE_FEE' } });
    await settle(payment, false);
    await addLateFees(organizationId, { client, now });
    expect(await fees()).toBe(1);
    expect(await payment.due()).toBe(RENT + 7_500);
    // They had sent it in time.
    await settle(payment, true);
    expect(await fees()).toBe(0);
  });

  it('stay as a deposit statement counted with them', async () => {
    await rolledBack(client, async (own) => {
      const h = await stayLandlord(own, january);
      const { organizationId } = h;
      const { id: leaseId } = await year(h, own);
      const { id } = await own.payment.create({
        data: {
          ...{ organizationId, leaseId, amount: '1850', status: 'PENDING' },
          ...{ providerReference: `pi_${randomUUID()}`, createdAt: d('2026-12-26') },
        },
      });
      const answer = (received: boolean) =>
        settleUnanswered({ ...manager, organizationId }, id, received, {
          ...{ client: own, now: january, provider: new Bank() },
        });
      await answer(true);
      await leave(h, own, leaseId);
      await send(h, own, leaseId);
      await expect(answer(false)).rejects.toThrow(
        'This is on the deposit statement. Reopen it to change this.',
      );
      expect(await own.payment.count({ where: { id, status: 'SUCCEEDED' } })).toBe(1);
    });
  });

  it('that a manager took for paid can still turn out not to be', async () => {
    const [payment, sure] = [await sent(8), await sent(8)];
    await settle(payment, true);
    await settle(sure, true, new Bank({ [sure.reference]: 'succeeded' }));
    const report = (eventType: string, { organizationId, reference }: typeof payment) =>
      applyPaymentWebhook(
        { provider: 'mock', organizationId, eventType },
        JSON.stringify({ data: { providerReference: reference, failure: 'money' } }),
        client,
      );
    await report('payment.failed', payment);
    expect(await payment.stored()).toMatchObject({
      ...{ status: 'FAILED', failure: 'money', answeredByHand: false },
    });
    // What the bank had said itself stands.
    await report('payment.failed', sure);
    expect((await sure.stored()).status).toBe('SUCCEEDED');
  });

  it('that a manager was right about need no other answer', async () => {
    const payment = await sent(8);
    await settle(payment, true);
    const bank = new Bank({ [payment.reference]: 'succeeded' });
    expect(await settle(payment, false, bank)).toEqual({ received: true, byBank: true });
    expect(await payment.stored()).toMatchObject({
      ...{ status: 'SUCCEEDED', paidAt: now, answeredByHand: false },
    });
  });

  it('that got no answer at all are asked for again, once nobody waits for it any more', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { organizationId, lease, method } = await newLandlord();
    const { id: leaseId, tenantId } = await lease();
    const askedAt = new Date(now.getTime() - 90_000);
    const { id, lease: its } = await client.payment.create({
      data: toAskFor({
        organizationId,
        leaseId,
        paymentMethodId: await method(tenantId, 'card'),
        amountCents: RENT,
        feeCents: 5_365,
        key: randomUUID(),
        now: askedAt,
      }),
      include: { lease: { select: { unit: { select: { number: true } } } } },
    });
    const stored = () => client.payment.findUniqueOrThrow({ where: { id } });
    const provider = new Bank();
    const charge = vi.spyOn(provider, 'charge');
    const ask = (seconds: number) =>
      askAboutPayments({
        client,
        provider,
        organizationId,
        now: new Date(askedAt.getTime() + seconds * 1000),
      });
    expect(await ask(119)).toBe(0);
    expect(charge).not.toHaveBeenCalled();
    charge.mockRejectedValueOnce(new Error('Connection lost'));
    expect(await ask(120)).toBe(0);
    expect(await stored()).toMatchObject({ status: 'PENDING', providerReference: null });
    expect(await ask(3_600)).toBe(1);
    // With all that was asked for the first time.
    expect(charge).toHaveBeenLastCalledWith({
      paymentId: id,
      organizationId,
      method: { token: expect.stringMatching(/^pm_/), customer: null, type: 'card' },
      money: { amountCents: RENT + 5_365, currency: 'usd' },
      about: `Maple Court · Unit ${its.unit.number}`,
      // They were there when they paid. Autopay's turns come without them.
      present: true,
      key: (await stored()).requestKey,
    });
    expect(await stored()).toMatchObject({
      status: 'SUCCEEDED',
      providerReference: expect.stringMatching(/^charge_/),
    });
    expect(await ask(7_200)).toBe(0);
    expect(charge).toHaveBeenCalledTimes(2);
    quiet.mockRestore();
  });

  it('are looked for once the provider has forgotten the request', async () => {
    const { organizationId, lease, method } = await newLandlord();
    const { id: leaseId, tenantId } = await lease();
    const askedAt = new Date(now.getTime() - 9 * 86_400_000);
    const waiting = async () => {
      const { id } = await client.payment.create({
        data: toAskFor({
          organizationId,
          leaseId,
          paymentMethodId: await method(tenantId),
          amountCents: RENT,
          feeCents: 0,
          key: randomUUID(),
          now: askedAt,
        }),
      });
      return { id, organizationId, stored: () => client.payment.findUnique({ where: { id } }) };
    };
    const [arrived, never, asked] = [await waiting(), await waiting(), await waiting()];
    const bank = new Bank();
    const charge = vi.spyOn(bank, 'charge');
    const find: PaymentsProvider['findPayment'] = async ({ paymentId }) =>
      paymentId === never.id ? null : { id: `pi_${paymentId}`, status: 'succeeded' };
    bank.findPayment = find as Bank['findPayment'];
    // A manager can ask, too.
    expect(await settle(asked, false, bank)).toEqual({ received: true, byBank: true });
    expect(await askAboutPayments({ client, now, provider: bank, organizationId })).toBe(2);
    expect(await arrived.stored()).toMatchObject({
      status: 'SUCCEEDED',
      providerReference: `pi_${arrived.id}`,
      failure: null,
    });
    expect(await never.stored()).toMatchObject({
      status: 'FAILED',
      providerReference: null,
      failure: 'unsent',
    });
    expect(charge).not.toHaveBeenCalled();
  });

  it('without a number at the bank are only settled by a manager', async () => {
    const { id, organizationId, stored } = await sent(8);
    await client.payment.update({ where: { id }, data: { providerReference: null } });
    const bank = new Bank();
    await askAboutPayments({ client, now, provider: bank });
    expect(await settle({ id, organizationId }, true, bank)).toEqual({
      received: true,
      byBank: false,
    });
    expect(bank.asked).not.toContain(null);
    expect((await stored()).status).toBe('SUCCEEDED');
  });

  it('keep the answer that arrives while a manager decides', async () => {
    const paid = await sent(8);
    const bank = new Bank();
    bank.paymentStatus = async () => {
      await applyPaymentWebhook(
        { provider: 'mock', organizationId: paid.organizationId, eventType: 'payment.succeeded' },
        JSON.stringify({ data: { providerReference: paid.reference } }),
        client,
      );
      return null;
    };
    await expect(settle(paid, false, bank)).rejects.toThrow('settled already');
    expect((await paid.stored()).status).toBe('SUCCEEDED');
    expect(await paid.notes()).toEqual([]);
  });
});
