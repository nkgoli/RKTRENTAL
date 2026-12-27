import type { PrismaClient, Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { connect } from '@/lib/db/connect';
import { applyLateFee, applyPaymentWebhook } from '@/lib/ledger';
import {
  addDueLateFees,
  addLateFees,
  lateFeesFrom,
  leaseFees,
  setLateFees,
} from '@/lib/ledger/automatic-fees';
import { changeCharge, removeCharge } from '@/lib/ledger/charges';
import { lateFeeKey, rentKey } from '@/lib/ledger/core';
import { changeReceived, recordReceived } from '@/lib/ledger/received';
import { recordNotice } from '@/lib/leases/events';
import { sendNotices } from '@/lib/notifications/run';
import { setNotice } from '@/lib/notifications/settings';
import { loadTenantPayView } from '@/lib/tenant-pay';
import { createLandlord, d } from './landlord';
import { notesOn } from './notes';
import { rolledBack } from './rolled-back';

const at = (time: string) => new Date(`2026-${time}:00.000Z`);
/** December's rent was due on the first, with five days of grace: its last day was the sixth. */
const due = at('12-01T01:00');
const late = at('12-07T12:30');
const input = (amountCents: number, day: string) => ({
  amountCents,
  paidAt: d(day),
  paidWith: 'CHECK' as const,
  checkNumber: null,
  note: null,
});

async function landlordWithFees(client: PrismaClient, on: Date | null = at('11-20T00:00')) {
  const h = await createLandlord(client, due);
  const { organizationId } = h;
  if (on) await setLateFees(organizationId, true, { client, now: on });
  const editor = { organizationId, name: 'Jordan Mills' };
  /** A lease from December on, with that month's rent on its ledger. */
  const lease = async (data: Partial<Prisma.LeaseUncheckedCreateInput> = {}) => {
    const { id } = await h.lease({ startDate: d('2026-12-01'), endDate: d('2027-11-30'), ...data });
    await h.post();
    return id;
  };
  const round = (now = late) => addLateFees(organizationId, { client, now });
  const charge = (leaseId: string, description: string) =>
    client.charge.findFirst({ where: { leaseId, description } });
  const rent = async (leaseId: string) => (await charge(leaseId, rentKey(leaseId, '2026-12')))!;
  const fee = (leaseId: string) => charge(leaseId, lateFeeKey(leaseId, '2026-12'));
  /** What December's late fee is, if there is one. */
  const cents = async (leaseId: string) => {
    const row = await fee(leaseId);
    return row && Number(row.amount) * 100;
  };
  const record = (leaseId: string, amountCents: number, day: string, now = late) =>
    recordReceived(organizationId, { leaseId, key: randomUUID() }, input(amountCents, day), {
      client,
      now,
    });
  const said = async (leaseId: string) =>
    (await notesOn(client, { leaseId })).map(({ actorName, message }) =>
      actorName ? `${actorName}: ${message}` : message,
    );
  return { ...h, editor, lease, round, rent, fee, cents, record, said };
}

describe.skipIf(process.env.RUN_DB_INTEGRATION !== '1')('automatic late fees (PostgreSQL)', () => {
  const prisma = connect();
  afterAll(() => prisma.$disconnect());

  it('are off until a landlord wants them, and keep the day they were switched on', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlordWithFees(client, null);
      const [id, other] = [h.organizationId, await landlordWithFees(client, null)];
      const lease = await h.lease();
      expect(await lateFeesFrom(id, client)).toBeNull();
      expect(await h.round()).toBe(0);
      const on = at('12-06T10:00');
      await setLateFees(id, true, { client, now: on });
      await setLateFees(id, true, { client, now: late });
      expect(await lateFeesFrom(id, client)).toEqual(on);
      expect(await lateFeesFrom(other.organizationId, client)).toBeNull();
      expect(await h.round()).toBe(1);
      // Switched off, what is there stays and nothing is added.
      await setLateFees(id, false, { client, now: late });
      expect(await lateFeesFrom(id, client)).toBeNull();
      expect(await h.cents(lease)).toBe(7_500);
      const second = await h.lease();
      expect(await h.round()).toBe(0);
      // Switched on again, December is the manager's.
      await setLateFees(id, true, { client, now: at('12-08T09:00') });
      expect(await h.round(at('12-08T10:00'))).toBe(0);
      expect(await h.cents(second)).toBeNull();
    }));

  it('are added once the last day is over, and the lease says so', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlordWithFees(client);
      const [unpaid, paid, partly] = [await h.lease(), await h.lease(), await h.lease()];
      await h.pay(paid, '1850.00', '2026-12-04');
      await h.pay(partly, '1000.00', '2026-12-04');
      expect(await h.round(at('12-07T11:59'))).toBe(0);
      expect(await h.round()).toBe(2);
      expect(await h.fee(unpaid)).toMatchObject({
        kind: 'LATE_FEE',
        automatic: true,
        dueDate: d('2026-12-07'),
        createdAt: late,
      });
      expect([await h.cents(unpaid), await h.cents(partly)]).toEqual([7_500, 7_500]);
      expect(await h.cents(paid)).toBeNull();
      expect(await h.said(unpaid)).toEqual([
        'December late fee added automatically: $75.00 · Rent was due by Dec 6, 2026',
      ]);
      expect(await h.said(paid)).toEqual([]);
      // Every hour after that finds nothing more to do.
      expect(await h.round(at('12-07T13:30'))).toBe(0);
      expect(await h.round(at('12-20T13:30'))).toBe(0);
      expect(await h.said(unpaid)).toHaveLength(1);
    }));

  it('post the rent themselves, so that it was there to be paid', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlordWithFees(client);
      const lease = await h.lease();
      await client.charge.deleteMany({ where: { leaseId: lease } });
      expect(await h.round(due)).toBe(0);
      expect(await h.rent(lease)).toMatchObject({ createdAt: due });
      expect(await h.round()).toBe(1);
      // A server that slept through it asks for the rent, and not for a fee.
      const slept = await h.lease();
      await client.charge.deleteMany({ where: { leaseId: slept } });
      expect(await h.round()).toBe(0);
      expect(await h.rent(slept)).toMatchObject({ createdAt: late });
      expect(await h.cents(slept)).toBeNull();
    }));

  it('are only for leases that are signed, still run and ask for one', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlordWithFees(client);
      const ended = await h.lease();
      await client.lease.update({ where: { id: ended }, data: { status: 'ENDED' } });
      const free = await h.lease({ lateFee: '0' });
      const waits = await h.lease();
      await client.leaseAgreement.create({
        data: {
          organizationId: h.organizationId,
          leaseId: waits,
          version: 1,
          snapshot: {},
          snapshotHash: 'a'.repeat(64),
        },
      });
      expect(await h.round()).toBe(0);
      for (const lease of [ended, free, waits]) expect(await h.cents(lease)).toBeNull();
    }));

  it('go again when a check turns out to have come in time', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlordWithFees(client);
      const [early, same, late_] = [await h.lease(), await h.lease(), await h.lease()];
      expect(await h.round()).toBe(3);
      const now = at('12-09T15:00');
      await h.record(early, 185_000, '2026-12-03', now);
      expect(await h.cents(early)).toBeNull();
      expect((await h.said(early)).at(-1)).toBe(
        'December late fee removed: $75.00 · Rent was paid by Dec 6, 2026',
      );
      await h.record(same, 185_000, '2026-12-06', now);
      expect(await h.cents(same)).toBeNull();
      // This one came late. Its date is put right, and then wrong again.
      const saved = await h.record(late_, 185_000, '2026-12-08', now);
      expect(await h.cents(late_)).toBe(7_500);
      const change = (day: string) =>
        changeReceived(h.editor, 'paymentId' in saved ? saved.paymentId : '', input(185_000, day), {
          client,
          now,
        });
      await change('2026-12-05');
      expect(await h.cents(late_)).toBeNull();
      await change('2026-12-08');
      expect(await h.cents(late_)).toBeNull();
      expect(await h.round(at('12-09T16:00'))).toBe(1);
      expect(await h.cents(late_)).toBe(7_500);
    }));

  it('wait for a bank payment, come when it fails, and go when it arrives after all', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlordWithFees(client);
      const lease = await h.lease();
      const reference = `pi_${randomUUID()}`;
      await client.payment.create({
        data: {
          organizationId: h.organizationId,
          leaseId: lease,
          amount: '1850.00',
          status: 'PENDING',
          providerReference: reference,
          createdAt: at('12-05T20:00'),
        },
      });
      const news = (eventType: string) =>
        applyPaymentWebhook(
          { provider: 'mock', organizationId: h.organizationId, eventType },
          JSON.stringify({ data: { providerReference: reference } }),
          client,
        );
      expect(await h.round()).toBe(0);
      await news('payment.failed');
      expect(await h.round(at('12-08T12:30'))).toBe(1);
      await news('payment.succeeded');
      expect(await h.cents(lease)).toBeNull();
      expect(await h.round(at('12-08T13:30'))).toBe(0);
    }));

  it('leave alone what a manager added, changed or let go of', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlordWithFees(client);
      const [waived, lowered, byHand] = [await h.lease(), await h.lease(), await h.lease()];
      await applyLateFee(
        {
          organizationId: h.organizationId,
          leaseId: byHand,
          month: '2026-12',
          asOf: at('12-07T09:00'),
        },
        client,
      );
      expect(await h.round()).toBe(2);
      const change = async (lease: string, amountCents: number) =>
        changeCharge(
          h.editor,
          (await h.fee(lease))!.id,
          { was: 7_500, amountCents, reason: null },
          { client },
        );
      await change(waived, 0);
      await change(lowered, 2_500);
      expect(await h.round(at('12-08T12:30'))).toBe(0);
      expect([await h.cents(waived), await h.cents(lowered), await h.cents(byHand)]).toEqual([
        0, 2_500, 7_500,
      ]);
      // In time after all: only the ones it added itself go.
      for (const lease of [waived, lowered, byHand]) await h.record(lease, 185_000, '2026-12-02');
      expect([await h.cents(waived), await h.cents(lowered), await h.cents(byHand)]).toEqual([
        0,
        null,
        7_500,
      ]);
    }));

  it('go with the rent they were for', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlordWithFees(client);
      const [waived, movesOut] = [
        await h.lease(),
        await h.lease({
          startDate: d('2025-11-01'),
          endDate: d('2026-10-31'),
          prorateLastMonth: true,
          monthlyRent: '1860.00',
        }),
      ];
      await h.pay(movesOut, '900.00', '2026-12-02');
      expect(await h.round()).toBe(2);
      const { id } = await h.rent(waived);
      await changeCharge(h.editor, id, { was: 185_000, amountCents: 0, reason: null }, { client });
      expect(await h.cents(waived)).toBeNull();
      // Fifteen days of December are $900.
      await recordNotice(
        h.organizationId,
        movesOut,
        { noticeGivenAt: d('2026-11-10'), moveOutDate: d('2026-12-15') },
        'Jordan Mills',
        client,
      );
      expect(Number((await h.rent(movesOut)).amount)).toBe(900);
      expect(await h.cents(movesOut)).toBeNull();
    }));

  it('are what the state allows of the unpaid part', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlordWithFees(client);
      await client.property.updateMany({
        where: { organizationId: h.organizationId },
        data: { state: 'VA' },
      });
      const lease = await h.lease({ lateFee: '250.00' });
      expect(await h.round()).toBe(1);
      expect(await h.cents(lease)).toBe(18_500);
      await h.record(lease, 100_000, '2026-12-04');
      expect(await h.cents(lease)).toBe(8_500);
      expect((await h.said(lease)).at(-1)).toBe('December late fee changed: $185.00 → $85.00');
      // What came late doesn't lower it.
      await h.record(lease, 50_000, '2026-12-07');
      expect(await h.cents(lease)).toBe(8_500);
    }));

  it('are listed for every lease, with what its state allows, home by home', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlordWithFees(client);
      const { organizationId } = h;
      const { id: propertyId } = await client.property.create({
        data: {
          organizationId,
          name: 'Birch House',
          type: 'MULTI_UNIT',
          street: '2 Birch St',
          city: 'Portland',
          state: 'ME',
          postalCode: '04101',
        },
      });
      const unit = async (number: string) => {
        const data = { organizationId, propertyId, number, status: 'OCCUPIED' as const };
        return (await client.unit.create({ data })).id;
      };
      const tenth = await h.lease({ unitId: await unit('10'), graceDays: 20, lateFee: '40.00' });
      const second = await h.lease({ unitId: await unit('2') });
      const texas = await h.lease({ lateFee: '0' });
      // Neither one that nobody has signed yet, nor one that is over.
      const unsigned = await h.lease({ unitId: await unit('3') });
      await client.leaseAgreement.create({
        data: {
          organizationId,
          leaseId: unsigned,
          version: 1,
          snapshot: {},
          snapshotHash: '0'.repeat(64),
        },
      });
      await h.lease({ unitId: await unit('4'), status: 'ENDED' });
      const other = await landlordWithFees(client);
      await other.lease();

      const fees = await leaseFees(organizationId, client);
      expect(fees.map(({ leaseId }) => leaseId)).toEqual([second, tenth, texas]);
      expect(fees[0]).toEqual({
        leaseId: second,
        tenant: 'Alex Rivera',
        home: 'Birch House · Unit 2',
        graceDays: 15,
        leaseGraceDays: 5,
        cents: 7_400,
        leaseCents: 7_500,
      });
      expect(fees[1]).toMatchObject({ graceDays: 20, leaseGraceDays: 20, cents: 4_000 });
      expect(fees[2]).toMatchObject({ graceDays: 5, cents: 0, leaseCents: 0 });
    }));

  it('are told to the tenant ahead: on their Pay page, and in the emails about rent', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlordWithFees(client);
      const { organizationId } = h;
      const { email } = await client.user.create({
        data: {
          organizationId,
          name: 'Jordan Mills',
          role: 'MANAGER',
          email: `jordan-${organizationId}@example.test`,
        },
      });
      const { tenantId } = await client.leaseTenant.findFirstOrThrow({
        where: { leaseId: await h.lease() },
      });
      await client.tenant.update({ where: { id: tenantId }, data: { email: `alex-${email}` } });
      for (const kind of ['RENT_DUE', 'RENT_LATE'] as const)
        await setNotice({ organizationId, subjectId: 'jordan' }, kind, true, { client, now: due });
      const said = async (now: Date) => {
        const channel = {
          mode: 'sandbox',
          origin: 'https://rentals.example',
          transport: { name: 'mock', send: vi.fn() },
        } as const;
        await sendNotices(organizationId, channel, { client, now });
        const sent = await client.emailDelivery.findMany({ where: { organizationId } });
        return sent.map(({ kind, body }) => [kind, body]);
      };
      const fee = async (now: Date) =>
        (await loadTenantPayView(organizationId, tenantId, now, client))!.lateFee;
      const ahead = { cents: 7_500, after: d('2026-12-06'), automatic: true };
      expect(await fee(at('12-01T16:00'))).toMatchObject(ahead);
      expect(await said(at('12-01T16:00'))).toEqual([
        ['RENT_DUE', expect.stringContaining('$75 after December 6, 2026')],
      ]);
      await h.round();
      expect(await fee(at('12-07T16:00'))).toBeNull();
      expect(await said(at('12-07T16:00'))).toContainEqual([
        'RENT_LATE',
        expect.stringContaining('$1,925 is unpaid, including the late fee of $75.'),
      ]);
      // Without them, only the lease speaks of one.
      await setLateFees(organizationId, false, { client, now: late });
      const { tenantId: other } = await client.leaseTenant.findFirstOrThrow({
        where: { leaseId: await h.lease() },
      });
      expect((await loadTenantPayView(organizationId, other, late, client))!.lateFee).toMatchObject(
        { ...ahead, automatic: false },
      );
    }));

  it('see what a removed charge had taken from the rent', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlordWithFees(client);
      const lease = await h.lease();
      const { id } = await client.charge.create({
        data: {
          organizationId: h.organizationId,
          leaseId: lease,
          kind: 'DEPOSIT',
          amount: '1850.00',
          dueDate: d('2026-11-01'),
          description: 'Second deposit',
          createdAt: due,
        },
      });
      // Long before the rent, it paid the deposit.
      await h.pay(lease, '1850.00', '2026-11-15');
      expect(await h.round()).toBe(1);
      await removeCharge(h.editor, id, { was: 185_000, reason: null }, { client });
      expect(await h.cents(lease)).toBeNull();
    }));

  it('are added for every landlord who wants them, whatever goes wrong with one', () =>
    rolledBack(prisma, async (client) => {
      const [broken, fine, off] = [
        await landlordWithFees(client),
        await landlordWithFees(client),
        await landlordWithFees(client, null),
      ];
      const leases = [await broken.lease(), await fine.lease(), await off.lease()];
      // Its ledger can't be read.
      const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
      const lease = client.lease;
      const findMany = vi.fn(async (args: Prisma.LeaseFindManyArgs) => {
        if (args.where?.organizationId === broken.organizationId) throw new Error('broken');
        return lease.findMany(args);
      });
      const partly = new Proxy(client, {
        get: (target, key) =>
          key === 'lease'
            ? new Proxy(lease, {
                get: (own, name) => (name === 'findMany' ? findMany : Reflect.get(own, name)),
              })
            : Reflect.get(target, key),
      });
      await addDueLateFees({ client: partly, now: late });
      expect(quiet).toHaveBeenCalled();
      quiet.mockRestore();
      expect(await broken.cents(leases[0])).toBeNull();
      expect(await fine.cents(leases[1])).toBe(7_500);
      expect(await off.cents(leases[2])).toBeNull();
    }));
});
