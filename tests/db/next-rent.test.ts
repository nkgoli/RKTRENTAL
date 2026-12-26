import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MockPaymentsProvider } from '@/lib/providers/mock';
import { rentState } from '@/lib/tenant-pay';
import { loadTenantPayView, payRent } from '@/lib/tenant-pay/service';
import { savedMethod } from './landlord';

const day = (value: string) => new Date(`${value}T00:00:00Z`);

/** Somebody who is paid up can pay the next rent early. It has to be the rent the lease asks for. */
describe.skipIf(process.env.RUN_DB_INTEGRATION !== '1')('the next rent (PostgreSQL)', () => {
  const client = new PrismaClient();
  const organizationId = `next-rent-${randomUUID()}`;
  let propertyId = '';

  beforeAll(async () => {
    await client.organization.create({ data: { id: organizationId, name: 'Next rent' } });
    ({ id: propertyId } = await client.property.create({
      data: {
        organizationId,
        name: 'Maple Court',
        type: 'MULTI_UNIT',
        street: '1 Maple St',
        city: 'Austin',
        state: 'TX',
        postalCode: '78701',
      },
    }));
  });
  afterAll(async () => {
    await client.organization.delete({ where: { id: organizationId } });
    await client.$disconnect();
  });

  type Terms = {
    startDate: string;
    endDate?: string;
    rentDueDay?: number;
    moveOutDate?: string;
    monthlyRent?: string;
    status?: 'ACTIVE' | 'ENDED';
  };
  let homes = 100;
  /** A tenant in a home of their own. */
  async function renter() {
    const { id: unitId } = await client.unit.create({
      data: { organizationId, propertyId, number: String((homes += 1)), status: 'OCCUPIED' },
    });
    const { id } = await client.tenant.create({ data: { organizationId, name: 'Alex Rivera' } });
    const lease = async (terms: Terms) =>
      (
        await client.lease.create({
          data: {
            organizationId,
            unitId,
            startDate: day(terms.startDate),
            endDate: day(terms.endDate ?? '2027-12-31'),
            moveOutDate: terms.moveOutDate ? day(terms.moveOutDate) : null,
            rentDueDay: terms.rentDueDay ?? 1,
            monthlyRent: terms.monthlyRent ?? '1850.00',
            deposit: '0',
            graceDays: 5,
            status: terms.status ?? 'ACTIVE',
            tenants: { create: { tenantId: id, isPrimary: true } },
          },
        })
      ).id;
    const pay = (
      leaseId: string,
      amount: string,
      at: string,
      status: 'SUCCEEDED' | 'PENDING' = 'SUCCEEDED',
    ) =>
      client.payment.create({
        data: {
          organizationId,
          leaseId,
          amount,
          status,
          providerReference: `next-rent-${randomUUID()}`,
          paidAt: new Date(at),
        },
      });
    const owe = (
      leaseId: string,
      amount: string,
      due: string,
      kind: 'DEPOSIT' | 'LATE_FEE' | 'OTHER',
    ) =>
      client.charge.create({ data: { organizationId, leaseId, amount, dueDate: day(due), kind } });
    const view = async (now: string) =>
      (await loadTenantPayView(organizationId, id, new Date(now), client))!;
    /** What the Pay page asks for. */
    const asked = async (now: string) => {
      const { leaseId, amountDue, alsoDueCents } = await view(now);
      return {
        leaseId,
        due: amountDue.dueDate?.toISOString().slice(0, 10) ?? null,
        cents: amountDue.totalDueCents,
        also: alsoDueCents,
      };
    };
    return { id, lease, pay, owe, view, asked };
  }

  /** What is asked of somebody with one lease who is paid up to `now`. */
  async function next(terms: Terms, now: string) {
    const alex = await renter();
    const id = await alex.lease(terms);
    // The first look posts this month's rent; it is then paid.
    await alex.asked(now);
    const posted = await client.charge.findMany({ where: { leaseId: id } });
    if (posted.some(({ dueDate }) => dueDate <= day(`${now.slice(0, 7)}-28`)))
      await alex.pay(id, '1850.00', now);
    const { due, cents } = await alex.asked(now);
    return { due, cents, charges: await client.charge.count({ where: { leaseId: id } }) };
  }

  it('is due on the day the lease says', async () => {
    const now = '2026-12-20T15:00:00Z';
    expect(await next({ startDate: '2026-01-01', rentDueDay: 15 }, now)).toEqual({
      due: '2027-01-15',
      cents: 185_000,
      charges: 2,
    });
    expect(await next({ startDate: '2026-01-01' }, now)).toMatchObject({ due: '2027-01-01' });
  });

  it('is not asked for before the lease starts', async () => {
    const now = '2026-12-20T15:00:00Z';
    const none = { due: null, cents: 0, charges: 0 };
    expect(await next({ startDate: '2027-02-01' }, now)).toEqual(none);
    // January is part of a month, which the lease charges for when it is set up.
    expect(await next({ startDate: '2027-01-15' }, now)).toEqual(none);
    expect(await next({ startDate: '2027-01-01' }, now)).toMatchObject({ due: '2027-01-01' });
  });

  it('is not asked for after the lease ends', async () => {
    const lease = { startDate: '2026-01-01', endDate: '2027-01-10' };
    const now = '2026-12-20T15:00:00Z';
    expect(await next({ ...lease, rentDueDay: 15 }, now)).toEqual({
      due: null,
      cents: 0,
      charges: 1,
    });
    expect(await next({ ...lease, rentDueDay: 5 }, now)).toMatchObject({ due: '2027-01-05' });
  });

  it('is not asked for after the day somebody moves out', async () => {
    const now = '2026-12-29T16:00:00Z';
    const leaving = (moveOutDate: string) => next({ startDate: '2026-01-01', moveOutDate }, now);
    expect(await leaving('2026-12-31')).toEqual({ due: null, cents: 0, charges: 1 });
    expect(await leaving('2027-01-15')).toMatchObject({ due: '2027-01-01', charges: 2 });
  });

  it('is that of the renewal in the last month of a lease', async () => {
    const alex = await renter();
    const last = await alex.lease({ startDate: '2026-01-01', endDate: '2026-12-31' });
    const renewal = await alex.lease({ startDate: '2027-01-01', monthlyRent: '1950.00' });
    const now = '2026-12-20T15:00:00Z';
    // December comes first.
    expect(await alex.asked(now)).toMatchObject({ leaseId: last, due: '2026-12-01' });
    expect(await client.charge.count({ where: { leaseId: renewal } })).toBe(0);
    await alex.pay(last, '1850.00', now);
    const january = { leaseId: renewal, due: '2027-01-01', cents: 195_000, also: 0 };
    expect(await alex.asked(now)).toEqual(january);
    // Another look adds nothing, and nor does the month itself.
    expect(await alex.asked(now)).toEqual(january);
    expect(await alex.asked('2027-01-02T15:00:00Z')).toEqual(january);
    await alex.pay(renewal, '1950.00', now);
    expect(await alex.asked(now)).toMatchObject({ due: null, cents: 0 });
    expect(await client.charge.count({ where: { leaseId: renewal } })).toBe(1);
  });

  it('comes with what is due on the same day, like the deposit of a new lease', async () => {
    const alex = await renter();
    const id = await alex.lease({ startDate: '2027-01-01' });
    await alex.owe(id, '1850.00', '2027-01-01', 'DEPOSIT');
    const first = { leaseId: id, due: '2027-01-01', cents: 370_000, also: 0 };
    expect(await alex.asked('2026-12-29T16:00:00Z')).toEqual(first);
    // This month's, when the lease begins later in it.
    const sam = await renter();
    const soon = await sam.lease({ startDate: '2026-12-15', rentDueDay: 15 });
    await sam.owe(soon, '500.00', '2026-12-15', 'DEPOSIT');
    expect(await sam.asked('2026-12-10T16:00:00Z')).toMatchObject({
      due: '2026-12-15',
      cents: 235_000,
    });
  });

  it('waits for an old balance until the days in which it is announced', async () => {
    const alex = await renter();
    const old = await alex.lease({
      startDate: '2025-01-01',
      endDate: '2025-12-31',
      status: 'ENDED',
    });
    await alex.owe(old, '70.00', '2025-12-01', 'OTHER');
    const id = await alex.lease({ startDate: '2026-01-01' });
    await alex.asked('2026-12-20T15:00:00Z');
    await alex.pay(id, '1850.00', '2026-12-20');
    const balance = { leaseId: old, due: '2025-12-01', cents: 7_000 };
    expect(await alex.asked('2026-12-20T15:00:00Z')).toMatchObject(balance);
    expect(await alex.asked('2026-12-28T16:00:00Z')).toMatchObject(balance);
    expect(await alex.asked('2026-12-29T16:00:00Z')).toEqual({
      leaseId: id,
      due: '2027-01-01',
      cents: 185_000,
      also: 7_000,
    });
  });

  it('is there in those days for somebody with a fee from before, and comes before it', async () => {
    const alex = await renter();
    const id = await alex.lease({ startDate: '2026-01-01' });
    await alex.asked('2026-12-20T15:00:00Z');
    await alex.pay(id, '1850.00', '2026-12-20');
    await alex.owe(id, '75.00', '2026-12-07', 'LATE_FEE');
    await alex.owe(id, '20.00', '2026-12-10', 'OTHER');
    const fees = { leaseId: id, due: '2026-12-07', cents: 9_500 };
    expect(await alex.asked('2026-12-28T16:00:00Z')).toMatchObject(fees);
    expect(await alex.asked('2026-12-29T16:00:00Z')).toMatchObject({ ...fees, cents: 194_500 });
    await alex.pay(id, '1850.00', '2026-12-29');
    const { amountDue } = await alex.view('2026-12-29T16:00:00Z');
    expect(amountDue.lines.map(({ kind }) => kind)).toEqual(['LATE_FEE', 'OTHER']);
  });

  describe('that the ledger has since the first, and is due later in the month', () => {
    /** Due on the 23rd. December's is late, and had a fee. */
    async function late() {
      const alex = await renter();
      const id = await alex.lease({ startDate: '2026-12-23', rentDueDay: 23 });
      await alex.asked('2026-12-23T15:00:00Z');
      await alex.owe(id, '75.00', '2026-12-29', 'LATE_FEE');
      const seen = async (now: string) => {
        const { amountDue, later, open } = await alex.view(now);
        return {
          asks: amountDue.totalDueCents,
          due: amountDue.dueDate?.toISOString().slice(0, 10),
          kinds: amountDue.lines.map(({ kind }) => kind),
          later: later.map(({ dueDate, cents }) => [dueDate.toISOString().slice(0, 10), cents]),
          open: open.totalDueCents,
        };
      };
      return { ...alex, leaseId: id, seen };
    }
    const january = ['2027-01-23', 185_000];

    it('waits until that day for whoever is late with rent', async () => {
      const { leaseId, pay, seen, view } = await late();
      for (const now of ['2027-01-01T00:00:00Z', '2027-01-20T15:00:00Z', '2027-01-22T23:59:59Z']) {
        expect(await seen(now)).toEqual({
          asks: 192_500,
          due: '2026-12-23',
          kinds: ['RENT', 'LATE_FEE'],
          later: [january],
          open: 377_500,
        });
        const page = await view(now);
        expect(rentState(page, new Date(now))).toEqual({
          mark: 'late',
          title: '$1,925 is late',
          line: 'December rent and late fee',
          pay: 'Pay $1,925',
        });
      }
      expect(await seen('2027-01-23T00:00:00Z')).toMatchObject({
        asks: 377_500,
        due: '2026-12-23',
        kinds: ['RENT', 'LATE_FEE', 'RENT'],
        later: [],
      });
      // Once they aren't late any more it is the next rent, as for everybody else.
      await pay(leaseId, '1925.00', '2027-01-02');
      expect(await seen('2027-01-02T15:00:00Z')).toEqual({
        asks: 185_000,
        due: '2027-01-23',
        kinds: ['RENT'],
        later: [],
        open: 185_000,
      });
    });

    it('is asked for with a fee in the days in which it is announced', async () => {
      const { leaseId, pay, seen } = await late();
      await pay(leaseId, '1850.00', '2026-12-30');
      const fee = { asks: 7_500, due: '2026-12-29', kinds: ['LATE_FEE'], open: 192_500 };
      expect(await seen('2027-01-05T15:00:00Z')).toEqual({ ...fee, later: [january] });
      expect(await seen('2027-01-19T23:59:59Z')).toEqual({ ...fee, later: [january] });
      expect(await seen('2027-01-20T00:00:00Z')).toEqual({
        ...fee,
        asks: 192_500,
        kinds: ['LATE_FEE', 'RENT'],
        later: [],
      });
      // What is on its way for it is said, so what it is for is there too.
      await pay(leaseId, '1000.00', '2027-01-15', 'PENDING');
      expect(await seen('2027-01-15T15:00:00Z')).toEqual({
        asks: 92_500,
        due: '2026-12-29',
        kinds: ['LATE_FEE', 'RENT'],
        later: [],
        open: 92_500,
      });
    });

    it('is listed by its day with whatever else can wait', async () => {
      const { leaseId, owe, pay, seen } = await late();
      await owe(leaseId, '40.00', '2027-01-23', 'OTHER');
      await owe(leaseId, '20.00', '2027-02-10', 'OTHER');
      expect(await seen('2027-01-05T15:00:00Z')).toMatchObject({
        asks: 192_500,
        later: [
          ['2027-01-23', 189_000],
          ['2027-02-10', 2_000],
        ],
        open: 383_500,
      });
      // On the day of the rent it is the rent that counts.
      await pay(leaseId, '1925.00', '2027-01-06');
      await owe(leaseId, '30.00', '2027-01-25', 'OTHER');
      expect(await seen('2027-01-23T00:00:00Z')).toMatchObject({
        asks: 189_000,
        kinds: ['RENT', 'OTHER'],
        later: [
          ['2027-01-25', 3_000],
          ['2027-02-10', 2_000],
        ],
      });
    });

    it('is what they are asked for when nothing is due before it', async () => {
      const { leaseId, owe, pay, seen } = await late();
      await pay(leaseId, '1925.00', '2026-12-30');
      await owe(leaseId, '40.00', '2027-01-15', 'OTHER');
      const all = { due: '2027-01-15', kinds: ['OTHER', 'RENT'], later: [] };
      expect(await seen('2027-01-05T15:00:00Z')).toEqual({ ...all, asks: 189_000, open: 189_000 });
      // Also with a part of it on its way.
      await pay(leaseId, '1000.00', '2027-01-14', 'PENDING');
      expect(await seen('2027-01-05T15:00:00Z')).toEqual({ ...all, asks: 89_000, open: 89_000 });
    });

    it('can still be paid with the rest', async () => {
      const { id: tenantId, leaseId, view } = await late();
      const now = new Date('2027-01-05T15:00:00Z');
      const by = { organizationId, tenantId };
      const { asked, open } = await view(now.toISOString());
      const paymentMethodId = await savedMethod(client, by, { type: 'card' });
      const paid = await payRent(
        { ...by, leaseId, asked, amountCents: open.totalDueCents, paymentMethodId },
        { client, provider: new MockPaymentsProvider(), now },
      );
      expect(paid).toMatchObject({ status: 'SUCCEEDED', duplicate: false });
      expect((await view(now.toISOString())).settled).toEqual({
        dueDate: day('2027-01-23'),
        way: false,
      });
    });
  });

  it('waits for a bank transfer to arrive', async () => {
    const alex = await renter();
    const id = await alex.lease({ startDate: '2026-01-01' });
    await alex.asked('2026-12-20T15:00:00Z');
    await alex.pay(id, '1850.00', '2026-12-20', 'PENDING');
    expect(await alex.asked('2026-12-29T16:00:00Z')).toMatchObject({ due: null, cents: 0 });
    expect(await client.charge.count({ where: { leaseId: id } })).toBe(1);
    // By then it is due, whatever has become of the transfer.
    const january = { due: '2027-01-01', cents: 185_000 };
    expect(await alex.asked('2027-01-02T16:00:00Z')).toMatchObject(january);
  });

  it('is announced less what was paid towards it', async () => {
    const alex = await renter();
    const id = await alex.lease({ startDate: '2026-01-01' });
    const now = '2026-12-20T15:00:00Z';
    await alex.asked(now);
    const send = (amount: string) => alex.pay(id, amount, now, 'PENDING');
    const announced = async () => {
      const { settled, next } = await alex.view(now);
      return { settled, next };
    };
    await send('1850.00');
    const settled = { dueDate: day('2026-12-01'), way: true };
    const january = { dueDate: day('2027-01-01'), amountCents: 185_000 };
    expect(await announced()).toEqual({ settled, next: january });
    await send('500.00');
    expect(await announced()).toEqual({ settled, next: { ...january, amountCents: 135_000 } });
    // All of January, and some of February.
    await send('1400.00');
    expect(await announced()).toEqual({
      settled,
      next: { dueDate: day('2027-02-01'), amountCents: 180_000 },
    });
  });

  it('is not announced after the day somebody moves out', async () => {
    const now = '2026-12-20T15:00:00Z';
    const leaving = async (moveOutDate: string) => {
      const alex = await renter();
      const id = await alex.lease({ startDate: '2026-01-01', moveOutDate });
      await alex.asked(now);
      await alex.pay(id, '1850.00', now, 'PENDING');
      return (await alex.view(now)).next;
    };
    expect(await leaving('2026-12-31')).toBeNull();
    expect(await leaving('2027-01-31')).toEqual({
      dueDate: day('2027-01-01'),
      amountCents: 185_000,
    });
  });

  it('is not paid by the second of two submits', async () => {
    const alex = await renter();
    const id = await alex.lease({ startDate: '2026-01-01' });
    const now = new Date('2026-12-20T15:00:00Z');
    await alex.asked(now.toISOString());
    const provider = new MockPaymentsProvider();
    const by = { organizationId, tenantId: alex.id };
    const paymentMethodId = await savedMethod(client, by, { type: 'card' });
    const submit = () =>
      payRent(
        {
          ...by,
          leaseId: id,
          amountCents: 185_000,
          paymentMethodId,
        },
        { client, provider, now },
      );
    expect(await submit()).toMatchObject({ status: 'SUCCEEDED', duplicate: false });
    expect(await submit()).toMatchObject({ status: 'SUCCEEDED', duplicate: true });
    expect(await client.payment.count({ where: { leaseId: id } })).toBe(1);
    expect(await alex.asked(now.toISOString())).toMatchObject({ due: '2027-01-01' });
  });
});
