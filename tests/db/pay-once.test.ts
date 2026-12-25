import { PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { applyPaymentWebhook, lockLedger } from '@/lib/ledger';
import { MockPaymentsProvider } from '@/lib/providers/mock';
import { loadTenantPayView, payRent } from '@/lib/tenant-pay';
import { createLandlord, d } from './landlord';

/** Remembers what it took, and takes nothing before so many payments are under way. */
class Provider extends MockPaymentsProvider {
  readonly taken = new Map<string, number>();
  readonly keys: string[] = [];
  started = 0;
  private open = () => {};
  private reached = () => {};
  private readonly ready = new Promise<void>((resolve) => (this.open = resolve));
  /** Done once a payment waits for its answer. */
  readonly asked = new Promise<void>((resolve) => (this.reached = resolve));
  constructor(private readonly together = 1) {
    super();
  }
  /** Every payment asks for this after it has seen what is due, and before it is taken. */
  async createCustomer(input: Parameters<MockPaymentsProvider['createCustomer']>[0]) {
    this.start();
    return super.createCustomer(input);
  }
  start() {
    if (++this.started >= this.together) this.open();
  }
  async charge(input: Parameters<MockPaymentsProvider['charge']>[0]) {
    this.reached();
    await this.ready;
    this.keys.push(input.idempotencyKey);
    const answer = await super.charge(input);
    if (answer.status !== 'failed') this.taken.set(input.idempotencyKey, input.money.amountCents);
    return answer;
  }
  get amounts() {
    return [...this.taken.values()];
  }
}

type How = {
  method?: 'ach' | 'card';
  using?: PrismaClient;
  saveMethod?: boolean;
  providerToken?: string;
  /** What the page was sent, see `opened`. */
  page?: string;
};

/** Nobody pays for the same rent twice: not again, not with a roommate, not in another window. */
describe.skipIf(process.env.RUN_DB_INTEGRATION !== '1')('paying once (PostgreSQL)', () => {
  const client = new PrismaClient();
  const now = new Date('2026-12-20T15:00:00Z');
  const RENT = 185_000;
  const HALF = RENT / 2;
  let landlord: Awaited<ReturnType<typeof createLandlord>>;

  beforeAll(async () => {
    landlord = await createLandlord(client, now);
  });
  afterAll(async () => {
    await client.organization.delete({ where: { id: landlord.organizationId } });
    await client.$disconnect();
  });

  /** Alex and Sam rent a home together, and owe December. */
  async function roommates(provider = new Provider()) {
    const { organizationId } = landlord;
    const { id: leaseId, tenantId: alex } = await landlord.lease({
      startDate: d('2026-12-01'),
      endDate: d('2027-11-30'),
    });
    const sam = await landlord.tenant('Sam Chen');
    await client.leaseTenant.create({ data: { organizationId, leaseId, tenantId: sam } });
    await landlord.post();
    const pay = (
      tenantId: string,
      amountCents: number,
      { method = 'ach', using = client, saveMethod = false, providerToken, page }: How = {},
    ) =>
      payRent(
        {
          organizationId,
          tenantId,
          leaseId,
          amountCents,
          asked: page,
          method,
          providerToken:
            providerToken ?? (method === 'ach' ? 'tok_mock_bank_6789' : 'tok_mock_card_4242'),
          saveMethod,
        },
        { client: using, provider, now },
      );
    /** What the Pay page asks somebody for, what it says is on its way, and what is due next. */
    const asked = async (tenantId = alex) => {
      const { amountDue } = (await loadTenantPayView(organizationId, tenantId, now, client))!;
      const { totalDueCents, pendingCents, dueDate } = amountDue;
      return [totalDueCents, pendingCents, dueDate?.toISOString().slice(0, 10) ?? null];
    };
    /** Opens the Pay page, and gives what it sends along with a payment. */
    const opened = async (tenantId = alex) =>
      (await loadTenantPayView(organizationId, tenantId, now, client))!.asked;
    /** The bank sends it back. */
    const sendBack = async (amountCents: number) => {
      const { providerReference } = await client.payment.findFirstOrThrow({
        where: { leaseId, amount: amountCents / 100 },
      });
      await applyPaymentWebhook(
        { provider: 'mock', organizationId, eventType: 'payment.failed' },
        JSON.stringify({ data: { providerReference } }),
        client,
      );
    };
    const payments = async () =>
      (await client.payment.findMany({ where: { leaseId }, orderBy: { createdAt: 'asc' } })).map(
        ({ amount, status }) => [Number(amount) * 100, status],
      );
    return { organizationId, leaseId, alex, sam, provider, pay, asked, opened, sendBack, payments };
  }
  const duplicates = (answers: { duplicate: boolean }[]) =>
    answers.map(({ duplicate }) => duplicate).sort();

  it('asks nobody for money that is on its way', async () => {
    const { leaseId, alex, sam, provider, pay, asked, sendBack, payments } = await roommates();
    expect(await pay(alex, RENT)).toMatchObject({ status: 'PENDING', duplicate: false });
    for (const tenant of [alex, sam]) expect(await asked(tenant)).toEqual([0, RENT, null]);
    // A window that was still open says so, whoever it belongs to and however they pay.
    expect(await pay(alex, RENT)).toMatchObject({ status: 'PENDING', duplicate: true });
    const card = { method: 'card', saveMethod: true } as const;
    expect(await pay(sam, RENT, card)).toMatchObject({ duplicate: true, savedMethodId: null });
    await expect(pay(sam, 50_000)).rejects.toThrow('Nothing is due right now');
    expect(await payments()).toEqual([[RENT, 'PENDING']]);
    expect(provider.started).toBe(1);

    // It comes back: all of it is due again, and can be paid.
    await sendBack(RENT);
    expect(await asked(sam)).toEqual([RENT, 0, '2026-12-01']);
    for (const part of [135_000, 50_000])
      expect(await pay(alex, part)).toMatchObject({ status: 'PENDING', duplicate: false });
    // Only the last payment is one that was sent twice, not an older one that is as much.
    expect(await pay(sam, 50_000)).toMatchObject({ status: 'PENDING', duplicate: true });
    for (const older of [135_000, RENT])
      await expect(pay(sam, older)).rejects.toThrow('Nothing is due right now');
    expect(provider.amounts).toEqual([RENT, 135_000, 50_000]);
    // Nor is it one that came back, where the rent has been lowered to what is left.
    await sendBack(50_000);
    await client.charge.updateMany({ where: { leaseId }, data: { amount: 1_350 } });
    await expect(pay(sam, 50_000)).rejects.toThrow('Nothing is due right now');
    expect(await payments()).toEqual([
      [RENT, 'FAILED'],
      [135_000, 'PENDING'],
      [50_000, 'FAILED'],
    ]);
  });

  it('takes what is left while a part is on its way, and no more', async () => {
    const { alex, sam, provider, pay, asked } = await roommates();
    await pay(alex, 50_000);
    for (const tenant of [alex, sam])
      expect(await asked(tenant)).toEqual([135_000, 50_000, '2026-12-01']);
    await expect(pay(sam, RENT)).rejects.toThrow('more than the amount due');
    // The provider never heard of it.
    expect(provider.started).toBe(1);
    expect(await pay(sam, 135_000, { method: 'card' })).toMatchObject({ status: 'SUCCEEDED' });
    expect(await asked()).toEqual([0, 50_000, null]);
    expect(provider.taken.size).toBe(2);
  });

  it('takes one payment at a time for a lease', async () => {
    const both = await roommates(new Provider(2));
    const answers = await Promise.all([both.pay(both.alex, RENT), both.pay(both.sam, RENT)]);
    expect(duplicates(answers)).toEqual([false, true]);
    expect(answers[0].paymentId).toBe(answers[1].paymentId);
    expect(both.provider.amounts).toEqual([RENT]);
    expect(await both.payments()).toEqual([[RENT, 'PENDING']]);

    // Not the same amount, nor by the same means.
    const other = await roommates(new Provider(2));
    const settled = await Promise.allSettled([
      other.pay(other.alex, RENT),
      other.pay(other.sam, 100_000, { method: 'card' }),
    ]);
    expect(settled.map(({ status }) => status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(other.provider.taken.size).toBe(1);

    // Half each is what they owe together.
    const halves = await roommates(new Provider(2));
    const parts = await Promise.all([halves.pay(halves.alex, HALF), halves.pay(halves.sam, HALF)]);
    expect(duplicates(parts)).toEqual([false, false]);
    expect(halves.provider.amounts).toEqual([HALF, HALF]);
    expect(await halves.asked()).toEqual([0, RENT, null]);

    // One of them pressing twice is still one half.
    const twice = await roommates(new Provider(2));
    const press = () => twice.pay(twice.alex, HALF, { saveMethod: true });
    const same = await Promise.all([press(), press()]);
    expect(duplicates(same)).toEqual([false, true]);
    for (const { duplicate, savedMethodId } of same) expect(savedMethodId === null).toBe(duplicate);
    expect(twice.provider.amounts).toEqual([HALF]);
    expect(await twice.asked()).toEqual([HALF, HALF, '2026-12-01']);
  });

  it('takes most of the rent once when it is sent twice', async () => {
    const MOST = 100_000;
    const provider = new Provider(2);
    const { alex, pay, asked, opened, payments } = await roommates(provider);
    const page = await opened();
    const press = () => pay(alex, MOST, { page });
    // Both have seen all of it, but less than that is left when the second one gets its turn.
    const answers = await Promise.all([press(), press()]);
    expect(duplicates(answers)).toEqual([false, true]);
    expect(answers[0].paymentId).toBe(answers[1].paymentId);
    // So it is when the same request comes once more after that.
    expect(await press()).toMatchObject({ duplicate: true, paymentId: answers[0].paymentId });
    expect(provider.amounts).toEqual([MOST]);
    expect(await payments()).toEqual([[MOST, 'PENDING']]);
    expect(await asked()).toEqual([RENT - MOST, MOST, '2026-12-01']);
    // A card is another payment, whichever of the two comes first.
    await expect(pay(alex, MOST, { method: 'card' })).rejects.toThrow('more than the amount due');
    const card = await roommates();
    await card.pay(card.alex, MOST, { method: 'card' });
    await expect(card.pay(card.alex, MOST)).rejects.toThrow('more than the amount due');
  });

  it('leaves the ledger open while the provider takes its time', async () => {
    const provider = new Provider(2);
    const { organizationId, leaseId, alex, sam, pay, asked, payments } = await roommates(provider);
    const paying = pay(alex, RENT);
    await provider.asked;
    await client.$transaction((tx) => lockLedger(tx, organizationId, leaseId));
    expect(await asked(sam)).toEqual([RENT, 0, '2026-12-01']);
    expect(await payments()).toEqual([]);
    provider.start();
    await paying;
    expect(await asked(sam)).toEqual([0, RENT, null]);
  });

  it('keeps money on the ledger that was taken, whatever happens after that', async () => {
    const { alex, pay, asked, provider } = await roommates();
    /** Loses what a payment has written, as when the provider's answer comes too late. */
    const using = new Proxy(client, {
      get: (target, key) =>
        key === '$transaction'
          ? (work: (tx: unknown) => Promise<unknown>, options?: object) =>
              target.$transaction(async (tx) => {
                const result = await work(tx);
                if (options) throw new Error('Transaction already closed');
                return result;
              })
          : Reflect.get(target, key),
    });
    expect(await pay(alex, RENT, { method: 'card', using })).toMatchObject({
      status: 'SUCCEEDED',
      duplicate: false,
    });
    expect(provider.amounts).toHaveLength(1);
    expect(await asked()).toEqual([RENT, 0, '2027-01-01']);

    // Nor is it lost with a card that can't be saved.
    provider.attachPaymentMethod = () => Promise.reject(new Error('Try again later'));
    expect(await pay(alex, HALF, { method: 'card', saveMethod: true })).toMatchObject({
      status: 'SUCCEEDED',
      duplicate: false,
      savedMethodId: null,
    });
    expect(await asked()).toEqual([HALF, 0, '2027-01-01']);
  });

  it('takes a payment only for what its page asked for', async () => {
    const { alex, sam, provider, pay, asked, opened } = await roommates();
    const [page, card] = [await opened(), { method: 'card' } as const];
    expect(await pay(alex, RENT, { ...card, page })).toMatchObject({ status: 'SUCCEEDED' });
    // Opening it again adds the next rent. The old page doesn't pay for that one, but a new one does.
    expect(await asked()).toEqual([RENT, 0, '2027-01-01']);
    for (const who of [alex, sam])
      await expect(pay(who, RENT, { ...card, page })).rejects.toThrow('The amount due has changed');
    expect(provider.amounts).toHaveLength(1);
    const next = await opened();
    expect(await pay(alex, HALF, { page: next })).toMatchObject({ duplicate: false });
    // Nor does a page pay the same part of it twice.
    await expect(pay(alex, HALF, { page: next })).rejects.toThrow('The amount due has changed');
    expect(await pay(sam, HALF, { page: await opened(sam) })).toMatchObject({ duplicate: false });
    expect(provider.amounts.slice(1)).toEqual([HALF, HALF]);
  });

  it('does not pay for what is added while the payment before it is under way', async () => {
    const both = await roommates(new Provider(2));
    const page = await both.opened();
    const charge = both.provider.charge.bind(both.provider);
    both.provider.charge = async (input) => {
      const answer = await charge(input);
      const { organizationId, leaseId } = both;
      const next = { kind: 'RENT' as const, amount: '1850.00', dueDate: d('2027-01-01') };
      const description = `rent:${leaseId}:2027-01`;
      await client.charge.create({ data: { organizationId, leaseId, description, ...next } });
      return answer;
    };
    const answers = await Promise.all([
      both.pay(both.alex, RENT, { page }),
      both.pay(both.alex, RENT, { page, method: 'card' }),
    ]);
    expect(duplicates(answers)).toEqual([false, true]);
    expect(both.provider.taken.size).toBe(1);
    expect(await both.payments()).toHaveLength(1);
  });

  it('asks the provider again after a declined card', async () => {
    const both = await roommates(new Provider(2));
    const { alex, provider, pay, asked, opened, payments } = both;
    const page = await opened();
    const declined = { method: 'card', providerToken: 'tok_mock_declined_0002', page } as const;
    // Pressed twice, it is still one try.
    const tries = await Promise.allSettled([pay(alex, RENT, declined), pay(alex, RENT, declined)]);
    for (const { reason } of tries as PromiseRejectedResult[])
      expect(reason.message).toBe('The card was declined');
    expect(new Set(provider.keys).size).toBe(1);
    expect(await payments()).toEqual([[RENT, 'FAILED']]);
    expect(await asked()).toEqual([RENT, 0, '2026-12-01']);

    // The same card once more, and then another one: neither gets the answer to the first try.
    await expect(pay(alex, RENT, declined)).rejects.toThrow('The card was declined');
    expect(await pay(alex, RENT, { method: 'card', page })).toMatchObject({
      status: 'SUCCEEDED',
      duplicate: false,
    });
    expect(new Set(provider.keys).size).toBe(3);
    expect(provider.amounts).toHaveLength(1);
    expect(await payments()).toEqual([
      [RENT, 'FAILED'],
      [RENT, 'FAILED'],
      [RENT, 'SUCCEEDED'],
    ]);
  });

  it('keeps a declined payment that the provider has no id for, and saves no method', async () => {
    const { leaseId, alex, provider, pay, payments } = await roommates();
    for (const status of ['failed', 'requires_action'] as const) {
      provider.charge = async () => ({ id: '', status });
      await expect(pay(alex, RENT, { saveMethod: true })).rejects.toThrow(
        'This payment could not be completed',
      );
    }
    expect(await payments()).toEqual([
      [RENT, 'FAILED'],
      [RENT, 'FAILED'],
    ]);
    const rows = await client.payment.findMany({ where: { leaseId } });
    for (const { providerReference, paidAt } of rows) {
      expect(providerReference).toMatch(/^declined:/);
      expect(paidAt).toBeNull();
    }
    expect(await client.paymentMethod.count({ where: { tenantId: alex } })).toBe(0);
  });

  it('takes nothing for what the provider has already answered for', async () => {
    const paid = await roommates();
    await paid.pay(paid.alex, RENT);
    const { providerReference } = await client.payment.findFirstOrThrow({
      where: { leaseId: paid.leaseId },
    });
    const { alex, pay, asked, payments, provider } = await roommates();
    provider.charge = async () => ({ id: providerReference!, status: 'succeeded' });
    await expect(pay(alex, RENT)).rejects.toThrow('already used for a different payment');
    expect(await payments()).toEqual([]);
    expect(await asked()).toEqual([RENT, 0, '2026-12-01']);
  });

  it('shows somebody who has left the lease that their money is on its way to', async () => {
    const { organizationId } = landlord;
    const left = (from: string, until: string) => ({
      startDate: d(from),
      endDate: d(until),
      moveOutDate: d(until),
      status: 'ENDED' as const,
    });
    const first = await landlord.lease(left('2025-01-01', '2025-12-31'));
    const { tenantId, unitId } = first;
    await landlord.lease({ tenantId, unitId, ...left('2026-01-01', '2026-10-31') });
    await client.charge.create({
      data: {
        organizationId,
        leaseId: first.id,
        kind: 'OTHER',
        amount: '120.00',
        dueDate: d('2025-12-31'),
        description: 'Cleaning',
      },
    });
    const view = () => loadTenantPayView(organizationId, tenantId, now, client);
    expect(await view()).toMatchObject({ leaseId: first.id, amountDue: { totalDueCents: 12_000 } });
    await landlord.pay(first.id, '120.00', '2026-12-18', 'PENDING');
    expect(await view()).toMatchObject({
      leaseId: first.id,
      over: true,
      amountDue: { totalDueCents: 0, pendingCents: 12_000 },
    });
    // In their next home, nothing else is due after its rent.
    const next = { startDate: d('2026-12-01'), endDate: d('2027-11-30') };
    const { id: leaseId } = await landlord.lease({ tenantId, ...next });
    expect(await view()).toMatchObject({
      leaseId,
      over: false,
      amountDue: { totalDueCents: RENT, pendingCents: 0 },
      alsoDueCents: 0,
    });
  });
});
