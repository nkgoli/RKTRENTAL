import type { PrismaClient } from '@prisma/client';
import { afterAll, describe, expect, it } from 'vitest';
import { connect } from '@/lib/db/connect';
import { loadCollectionSeries } from '@/lib/returns/collected';
import { addCharge, endCharge } from '@/lib/ledger/charges';
import { applyLateFee, leaseLedger, loadPaymentsOverview } from '@/lib/ledger';
import { lateFeeKey, rentKey, stampOf } from '@/lib/ledger/core';
import type { ChargeInput } from '@/lib/ledger/payment-input';
import { homeLeases, toLedgerCharge } from '@/lib/ledger/store';
import { chargeFrom } from '@/lib/leases/monthly';
import { fitRent } from '@/lib/leases/rent';
import { changeTo, seen } from './charges';
import { createLandlord, d } from './landlord';
import { notesOn } from './notes';
import { rolledBack } from './rolled-back';

const now = new Date('2026-12-22T15:00:00.000Z');
const outdated = 'This charge has changed. Reload the page.';

/** A lease that has paid nothing yet, with December's rent on its ledger. */
async function unpaid(client: PrismaClient) {
  const h = await createLandlord(client, now);
  const lease = await h.lease({
    startDate: d('2026-09-01'),
    endDate: d('2027-08-31'),
    term: 'FIXED',
  });
  await h.post();
  const charge = (description: string) =>
    client.charge.findFirst({ where: { leaseId: lease.id, description } });
  const december = (await charge(rentKey(lease.id, '2026-12')))!;
  const editor = { organizationId: h.organizationId, name: 'Jordan Mills' };
  const change = (id: string, amountCents: number, more?: Partial<ChargeInput & { was: string }>) =>
    changeTo(client, editor, id, amountCents, more);
  const said = async () =>
    (await notesOn(client, { leaseId: lease.id })).map(
      ({ message, actorName }) => `${actorName}: ${message}`,
    );
  const statement = async (at = now) =>
    leaseLedger(
      await client.lease.findUniqueOrThrow({
        where: { id: lease.id },
        include: { charges: true, payments: true, unit: { select: { leases: homeLeases } } },
      }),
      at,
    );
  return { ...h, leaseId: lease.id, charge, december, editor, change, said, statement };
}

describe.skipIf(process.env.RUN_DB_INTEGRATION !== '1')('charges a manager changes', () => {
  const prisma = connect();
  afterAll(() => prisma.$disconnect());

  it('lowers one, keeps what it was, and says so on the lease', () =>
    rolledBack(prisma, async (client) => {
      const h = await unpaid(client);
      await h.change(h.december.id, 170_000, { reason: 'Heating was out' });
      await h.change(h.december.id, 160_000);
      const { amount, originalAmount } = (await h.charge(rentKey(h.leaseId, '2026-12')))!;
      expect([Number(amount), Number(originalAmount)]).toEqual([1600, 1850]);
      expect((await h.statement()).balanceCents).toBe(160_000);
      expect(await h.said()).toEqual([
        'Jordan Mills: December rent changed: $1,850.00 → $1,700.00 · Due Dec 1, 2026 · Heating was out',
        'Jordan Mills: December rent changed: $1,700.00 → $1,600.00 · Due Dec 1, 2026',
      ]);
      // Back to what it was, nothing has changed about it any more.
      await h.change(h.december.id, 185_000);
      expect((await h.charge(rentKey(h.leaseId, '2026-12')))!.originalAmount).toBeNull();
      // Saved without a change, there is nothing to say.
      await h.change(h.december.id, 185_000, { reason: 'No reason' });
      expect(await h.said()).toHaveLength(3);
    }));

  it('waives rent for good: it is not charged again, and nobody is late with it', () =>
    rolledBack(prisma, async (client) => {
      const h = await unpaid(client);
      expect(
        (await h.statement()).rows.find(({ chargeId }) => chargeId === h.december.id),
      ).toMatchObject({ status: 'LATE', balanceCents: 185_000 });
      await h.change(h.december.id, 0);
      expect(await h.post()).toBe(0);
      expect(await h.rent(h.leaseId)).toEqual(['2026-12-01']);
      const ledger = await h.statement();
      expect(ledger.balanceCents).toBe(0);
      expect(ledger.rows.find(({ chargeId }) => chargeId === h.december.id)).toMatchObject({
        status: 'WAIVED',
        amountCents: 0,
        originalCents: 185_000,
        byHand: false,
      });
      expect(await h.said()).toEqual([
        'Jordan Mills: December rent waived: $1,850.00 · Due Dec 1, 2026',
      ]);
      const fee = await applyLateFee(
        { organizationId: h.organizationId, leaseId: h.leaseId, month: '2026-12', asOf: now },
        client,
      );
      expect(fee).toEqual({ eligible: false, reason: 'paid' });
      // It stays waived when the lease is shortened by mistake and goes on after all.
      const lease = await client.lease.findUniqueOrThrow({ where: { id: h.leaseId } });
      await fitRent(client, h.organizationId, {
        id: h.leaseId,
        status: 'ACTIVE',
        startDate: lease.startDate,
        endDate: d('2026-11-30'),
        term: 'FIXED',
        monthlyRentCents: 185_000,
        lateFeeCents: 0,
        graceDays: 5,
        steps: null,
        extras: [],
        nextStart: null,
      });
      expect(await h.rent(h.leaseId)).toEqual(['2026-12-01']);
    }));

  it('counts rent as due the way it was changed', () =>
    rolledBack(prisma, async (client) => {
      const h = await unpaid(client);
      const december = async () => {
        const overview = await loadPaymentsOverview(h.organizationId, '2026-12', now, client);
        const [month] = (await loadCollectionSeries(h.organizationId, now, 6, client)).slice(-1);
        return [overview.rentDueCents, month.dueCents, overview.rows[0]?.status];
      };
      expect(await december()).toEqual([185_000, 185_000, 'LATE']);
      await h.change(h.december.id, 100_000);
      expect(await december()).toEqual([100_000, 100_000, 'LATE']);
      await h.change(h.december.id, 0);
      expect(await december()).toEqual([0, 0, 'PAID']);
    }));

  it('still counts somebody as late who owes older months', () =>
    rolledBack(prisma, async (client) => {
      const h = await unpaid(client);
      await chargeFrom(h.organizationId, h.leaseId, '2026-10-01', 'Jordan Mills', { client, now });
      await h.change(h.december.id, 0);
      const { rows, lateCount, lateCents, openCount } = await loadPaymentsOverview(
        h.organizationId,
        '2026-12',
        now,
        client,
      );
      expect(rows).toMatchObject([{ status: 'LATE', rentCents: 0, outstandingCents: 370_000 }]);
      expect([lateCount, lateCents, openCount]).toEqual([1, 370_000, 1]);
      await h.pay(h.leaseId, '3700.00', '2026-12-20');
      const paid = await loadPaymentsOverview(h.organizationId, '2026-12', now, client);
      expect(paid.rows).toMatchObject([{ status: 'PAID', rentCents: 0, outstandingCents: 0 }]);
      expect(paid.lateCount).toBe(0);
    }));

  it('waives a late fee, which can’t be added a second time', () =>
    rolledBack(prisma, async (client) => {
      const h = await unpaid(client);
      const month = { organizationId: h.organizationId, leaseId: h.leaseId, month: '2026-12' };
      const add = () => applyLateFee({ ...month, asOf: now }, client);
      await add();
      const fee = (await h.charge(lateFeeKey(h.leaseId, '2026-12')))!;
      const applied = async () =>
        (await loadPaymentsOverview(h.organizationId, '2026-12', now, client)).rows[0]
          .lateFeeApplied;
      expect(await applied()).toBe(true);
      await h.change(fee.id, 0, { reason: 'First time' });
      expect(await applied()).toBe(false);
      expect(await add()).toEqual({ eligible: false, reason: 'already-applied' });
      expect(await h.said()).toEqual([
        'Jordan Mills: December late fee waived: $75.00 · Due Dec 22, 2026 · First time',
      ]);
    }));

  it('leaves what was paid for it as credit', () =>
    rolledBack(prisma, async (client) => {
      const h = await unpaid(client);
      await h.pay(h.leaseId, '1850.00', '2026-12-02');
      await h.post();
      const before = (await h.statement()).balanceCents;
      await h.change(h.december.id, 135_000);
      expect((await h.statement()).balanceCents).toBe(before - 50_000);
    }));

  it('removes only what was added by hand', () =>
    rolledBack(prisma, async (client) => {
      const h = await unpaid(client);
      const key = 'lost-key';
      const lost = {
        ...({ kind: 'OTHER', description: 'Lost key' } as const),
        ...{ dueDate: d('2026-12-10'), amountCents: 7_500 },
      };
      await addCharge(h.editor, { leaseId: h.leaseId, key }, lost, { client });
      const was = await seen(client, key);
      const end = (id: string, change = {}) =>
        endCharge(h.editor, id, { was, reason: null, ...change }, { client });
      const cheaper = stampOf({ ...lost, amountCents: 7_000 });
      await expect(end(key, { was: cheaper })).rejects.toThrow(outdated);
      await end(key, { reason: 'It was found' });
      await expect(end(key)).rejects.toThrow(outdated);
      expect(await client.charge.count({ where: { leaseId: h.leaseId } })).toBe(1);
      // What the lease charges is waived instead, and once is enough.
      const december = () => client.charge.findUniqueOrThrow({ where: { id: h.december.id } });
      for (let time = 0; time < 2; time += 1)
        await end(h.december.id, { was: await seen(client, h.december.id) });
      const { amount, originalAmount } = await december();
      expect([Number(amount), Number(originalAmount)]).toEqual([0, 1850]);
      expect(await h.said()).toEqual([
        'Jordan Mills: Lost key added: $75.00 · Due Dec 10, 2026',
        'Jordan Mills: Lost key removed: $75.00 · Due Dec 10, 2026 · It was found',
        'Jordan Mills: December rent waived: $1,850.00 · Due Dec 1, 2026',
      ]);
    }));

  it('refuses a change to what somebody else has changed, and to another landlord’s', () =>
    rolledBack(prisma, async (client) => {
      const h = await unpaid(client);
      const was = stampOf(toLedgerCharge(h.december));
      await h.change(h.december.id, 170_000);
      await expect(h.change(h.december.id, 0, { was })).rejects.toThrow(outdated);
      const stranger = { organizationId: 'someone-else', name: 'Sam' };
      await expect(changeTo(client, stranger, h.december.id, 0)).rejects.toThrow(outdated);
      const theirs = { was: await seen(client, h.december.id), reason: null };
      await expect(endCharge(stranger, h.december.id, theirs, { client })).rejects.toThrow(
        outdated,
      );
      expect((await h.statement()).balanceCents).toBe(170_000);
    }));
});
