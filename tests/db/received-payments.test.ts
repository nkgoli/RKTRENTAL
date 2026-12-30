import { afterAll, describe, expect, it } from 'vitest';
import { connect } from '@/lib/db/connect';
import {
  ensureRentCharges,
  loadPaymentsOverview,
  runOwnerPayouts,
  unsentPayouts,
} from '@/lib/ledger';
import type { PaidWithName } from '@/lib/ledger/core';
import type { PaymentInput } from '@/lib/ledger/payment-input';
import {
  changeReceived,
  noteOnPayment,
  payableLeases,
  recordReceived,
  removeReceived,
} from '@/lib/ledger/received';
import { recordRefund } from '@/lib/ledger/refunds-by-hand';
import { PAID_WITH } from '@/lib/ledger/statement';
import { MockPaymentsProvider } from '@/lib/providers/mock';
import { check, idOf, now, openBooks as home } from './books';
import { d } from './landlord';
import { notesOn } from './notes';
import { rolledBack } from './rolled-back';

/** Cash, checks and Zelle that a manager enters: recorded, put right and taken off again. */
describe.skipIf(process.env.RUN_DB_INTEGRATION !== '1')('received payments (PostgreSQL)', () => {
  const prisma = connect();
  afterAll(() => prisma.$disconnect());

  it('keep the day, how they were paid, the number and the note', async () => {
    await rolledBack(prisma, async (client) => {
      const { record, organizationId, lease } = await home(client);
      const saved = await record();
      expect(saved).toMatchObject({ duplicate: false });
      // A second click, or a connection that dropped after the first.
      expect(await record()).toEqual({ paymentId: idOf(saved), duplicate: true });
      await expect(record({ amountCents: 1 })).rejects.toThrow('This payment is saved already.');
      expect(await client.payment.findMany({ where: { organizationId } })).toMatchObject([
        {
          leaseId: lease.id,
          status: 'SUCCEEDED',
          providerReference: `manual:${lease.id}:key-1`,
          paidAt: d('2026-12-03'),
          paidWith: 'CHECK',
          checkNumber: '1042',
          note: 'Dropped off',
        },
      ]);
    });
  });

  it('come and go back in every way there is to pay', async () => {
    await rolledBack(prisma, async (client) => {
      const { record, organizationId, options } = await home(client);
      const ways = Object.keys(PAID_WITH) as PaidWithName[];
      for (const paidWith of ways) {
        const paid = { paidWith, checkNumber: null };
        const paymentId = idOf(await record({ ...paid, amountCents: 5_000 }, `in-${paidWith}`));
        await recordRefund(
          organizationId,
          { paymentId, key: `back-${paidWith}` },
          { ...paid, amountCents: 5_000, refundedOn: d('2026-12-10'), note: null },
          options,
        );
      }
      const rows = await client.payment.findMany({ where: { organizationId } });
      expect(new Set(rows.map(({ paidWith }) => paidWith))).toEqual(new Set(ways));
      expect(rows.every((row) => row.refundedWith === row.paidWith)).toBe(true);
    });
  });

  it('go to any lease of this organization that isn’t a draft', async () => {
    await rolledBack(prisma, async (client) => {
      const { let_, options, organizationId, charge, owes } = await home(client);
      const stranger = await home(client);
      const draft = await let_('1', 'Drew Draft', { status: 'DRAFT' });
      const over = { status: 'ENDED', endDate: d('2026-11-30') };
      const even = await let_('2', 'Eve Even', over);
      const debtor = await let_('3', 'Omar Owes', over);
      await charge(debtor.id, '2026-11');
      const record = (leaseId: string) =>
        recordReceived(organizationId, { leaseId, key: 'k' }, check, options);
      for (const id of ['', 'nowhere', stranger.lease.id, draft.id])
        await expect(record(id)).rejects.toMatchObject({
          message: 'Choose a lease.',
          field: 'leaseId',
        });
      expect(await record(debtor.id)).toMatchObject({ duplicate: false });
      expect(await owes(debtor.id)).toBe(0);
      // Somebody who left can have paid too much, and that goes back to them.
      expect(await record(even.id)).toMatchObject({ duplicate: false });
      expect(await owes(even.id)).toBe(-185_000);
      expect(await client.payment.count({ where: { organizationId } })).toBe(2);
      expect(
        await client.payment.count({ where: { organizationId: stranger.organizationId } }),
      ).toBe(0);
    });
  });

  it('say which rent an earlier day adds before anything is saved', async () => {
    await rolledBack(prisma, async (client) => {
      const { record, organizationId, rent } = await home(client);
      const september = { paidAt: d('2026-09-04') };
      const adds = { from: '2026-09', until: '2026-10', cents: 370_000 };
      expect(await record(september)).toEqual({ adds });
      // The day was changed after the manager agreed to something else.
      expect(await record({ ...september, addsFrom: '2026-10' })).toEqual({ adds });
      expect(await client.payment.count({ where: { organizationId } })).toBe(0);
      expect(await record({ ...september, addsFrom: '2026-09' })).toMatchObject({
        duplicate: false,
      });
      await ensureRentCharges(organizationId, now, client);
      expect(await rent()).toEqual(['2026-09', '2026-10', '2026-11', '2026-12']);
      // From then on it is no news.
      expect(await record({ paidAt: d('2026-10-02') }, 'key-2')).toMatchObject({
        duplicate: false,
      });
    });
  });

  it('refuse a day that cannot be right', async () => {
    await rolledBack(prisma, async (client) => {
      const { record, lease } = await home(client);
      await expect(record({ paidAt: d('2025-02-20') })).rejects.toMatchObject({
        message: 'This is more than a year before the lease starts.',
        field: 'date',
      });
      await client.lease.update({ where: { id: lease.id }, data: { startDate: d('2023-03-01') } });
      await expect(record({ paidAt: d('2025-11-30') })).rejects.toMatchObject({
        message: 'The ledger goes back to Dec 2025.',
        field: 'date',
      });
    });
  });

  it('are put right, and the lease keeps what was changed', async () => {
    await rolledBack(prisma, async (client) => {
      const { record, manager, options, events, organizationId } = await home(client);
      const paymentId = idOf(await record());
      await client.payment.update({
        where: { id: paymentId },
        data: { paidAt: new Date('2026-12-03T17:45:00.000Z') },
      });
      const change = (input: Partial<PaymentInput> & { addsFrom?: string }) =>
        changeReceived(manager, paymentId, { ...check, ...input }, options);

      // A note is nobody else's business, and the same day keeps its time.
      await change({ note: 'Half in cash' });
      expect(await events()).toEqual([]);
      expect(await client.payment.findUnique({ where: { id: paymentId } })).toMatchObject({
        note: 'Half in cash',
        paidAt: new Date('2026-12-03T17:45:00.000Z'),
      });

      await change({
        amountCents: 158_000,
        paidAt: d('2026-12-04'),
        paidWith: 'ZELLE',
        checkNumber: null,
        note: null,
      });
      expect(await client.payment.findMany({ where: { organizationId } })).toMatchObject([
        {
          id: paymentId,
          paidAt: d('2026-12-04'),
          paidWith: 'ZELLE',
          checkNumber: null,
          note: null,
        },
      ]);
      expect(await events()).toEqual([
        [
          'Jordan Mills',
          'Payment changed: $1,850.00 · Check 1042 · Dec 3, 2026 → $1,580.00 · Zelle · Dec 4, 2026',
        ],
      ]);

      // Its own old day is not held against it.
      expect(await change({ paidAt: d('2026-10-02') })).toEqual({
        adds: { from: '2026-10', until: '2026-10', cents: 185_000 },
      });
      expect(await change({ paidAt: d('2026-10-02'), addsFrom: '2026-10' })).toMatchObject({
        paymentId,
      });
    });
  });

  it('are taken off, and the lease keeps what was there', async () => {
    await rolledBack(prisma, async (client) => {
      const { record, manager, options, events, organizationId, lease } = await home(client);
      const paymentId = idOf(await record());
      await removeReceived(manager, paymentId, options);
      expect(await client.payment.count({ where: { organizationId } })).toBe(0);
      expect(await notesOn(client, { organizationId })).toMatchObject([
        { leaseId: lease.id, kind: 'NOTE' },
      ]);
      expect(await events()).toEqual([
        ['Jordan Mills', 'Payment removed: $1,850.00 · Check 1042 · Dec 3, 2026'],
      ]);
      await expect(removeReceived(manager, paymentId, options)).rejects.toThrow(
        'This payment has changed. Reload the page.',
      );
    });
  });

  it('are put right and taken off with what went back of them', async () => {
    await rolledBack(prisma, async (client) => {
      const { record, manager, options, events, organizationId, owes } = await home(client);
      const paymentId = idOf(await record());
      const back = (amountCents: number, key: string) =>
        recordRefund(
          organizationId,
          { paymentId, key },
          {
            amountCents,
            refundedOn: d('2026-12-10'),
            paidWith: 'CASH',
            checkNumber: null,
            note: null,
          },
          options,
        );
      const rows = async () =>
        (
          await client.payment.findMany({
            where: { organizationId },
            orderBy: [{ amount: 'desc' }, { id: 'asc' }],
          })
        ).map(({ amount, status }) => [Number(amount), status]);
      const change = (input: Partial<PaymentInput>) =>
        changeReceived(manager, paymentId, { ...check, ...input }, options);
      await back(35_000, 'back-1');
      // What is typed is what came in, as on the check.
      await change({ amountCents: 200_000 });
      expect(await rows()).toEqual([
        [1650, 'SUCCEEDED'],
        [350, 'REFUNDED'],
      ]);
      await expect(change({ amountCents: 34_999 })).rejects.toMatchObject({
        message: '$350.00 of it went back.',
        field: 'amount',
      });
      await expect(change({ paidAt: d('2026-12-11') })).rejects.toMatchObject({
        message: 'Some of it went back before this day.',
        field: 'date',
      });
      // All of it went back, and then not all of it had.
      await change({ amountCents: 35_000 });
      expect(await rows()).toEqual([[350, 'REFUNDED']]);
      await change({ amountCents: 36_000 });
      expect(await rows()).toEqual([
        [350, 'REFUNDED'],
        [10, 'SUCCEEDED'],
      ]);
      expect(await owes()).toBe(370_000 - 1_000);
      await change({ amountCents: 35_000 });
      await removeReceived(manager, paymentId, options);
      expect(await rows()).toEqual([]);
      expect(await owes()).toBe(370_000);
      expect(await events()).toEqual(
        [
          'Payment changed: $1,850.00 · Check 1042 · Dec 3, 2026 → $2,000.00 · Check 1042 · Dec 3, 2026',
          'Payment changed: $2,000.00 · Check 1042 · Dec 3, 2026 → $350.00 · Check 1042 · Dec 3, 2026',
          'Payment changed: $350.00 · Check 1042 · Dec 3, 2026 → $360.00 · Check 1042 · Dec 3, 2026',
          'Payment changed: $360.00 · Check 1042 · Dec 3, 2026 → $350.00 · Check 1042 · Dec 3, 2026',
          'Payment removed: $350.00 · Check 1042 · Dec 3, 2026 · $350.00 refunded',
        ].map((message) => ['Jordan Mills', message]),
      );
    });
  });

  it('stay as they are when they were paid online or belong to somebody else', async () => {
    await rolledBack(prisma, async (client) => {
      const { record, manager, options, events, organizationId, lease } = await home(client);
      const stranger = await home(client);
      const online = await client.payment.create({
        data: {
          organizationId,
          leaseId: lease.id,
          amount: '10',
          status: 'SUCCEEDED',
          providerReference: 'pi_received_test',
          paidAt: d('2026-12-02'),
        },
      });
      const mine = idOf(await record());
      const theirs = idOf(await stranger.record());
      for (const id of [online.id, theirs, 'nowhere']) {
        await expect(changeReceived(manager, id, check, options)).rejects.toThrow(
          'This payment has changed. Reload the page.',
        );
        await expect(removeReceived(manager, id, options)).rejects.toThrow(
          'This payment has changed. Reload the page.',
        );
      }
      expect(await client.payment.count({ where: { organizationId } })).toBe(2);
      expect(await stranger.events()).toEqual([]);
      expect(await events()).toEqual([]);

      // What there is to say about an online one can be written down all the same.
      const noteOf = async (id: string) =>
        (await client.payment.findUniqueOrThrow({ where: { id } })).note;
      await noteOnPayment(organizationId, online.id, 'For the garage', options);
      expect(await noteOf(online.id)).toBe('For the garage');
      await noteOnPayment(organizationId, online.id, null, options);
      expect(await noteOf(online.id)).toBeNull();
      for (const id of [mine, theirs])
        await expect(noteOnPayment(organizationId, id, 'Mine', options)).rejects.toThrow(
          'This payment has changed. Reload the page.',
        );
      expect(await noteOf(theirs)).toBe('Dropped off');
    });
  });

  it('are offered for every lease that runs or still owes', async () => {
    await rolledBack(prisma, async (client) => {
      const { record, let_, charge, options, organizationId, property, lease } = await home(client);
      await record({ amountCents: 370_500 });
      // Dana has signed for the year after, and Omar has left owing a month.
      await client.lease.create({
        data: {
          organizationId,
          unitId: lease.unitId,
          startDate: d('2027-03-01'),
          endDate: d('2028-02-29'),
          monthlyRent: '1900',
          deposit: '0',
          status: 'ACTIVE',
          tenants: {
            create: {
              tenantId: (
                await client.leaseTenant.findFirstOrThrow({ where: { leaseId: lease.id } })
              ).tenantId,
            },
          },
        },
      });
      const over = { status: 'ENDED', endDate: d('2026-11-30') };
      await let_('2', 'Eve Even', over);
      await charge((await let_('3', 'Omar Owes', over)).id, '2026-11');
      await let_('5', 'Drew Draft', { status: 'DRAFT' });
      await let_('6', 'Abel Young');

      const offered = await payableLeases(organizationId, {}, options);
      expect(offered.map(({ label, active, owesCents }) => [label, active, owesCents])).toEqual([
        ['Abel Young · Maple Court · Unit 6', true, 0],
        ['Dana Ortiz · Maple Court · Unit 4B · Mar 2026 – Feb 2027', true, -500],
        ['Dana Ortiz · Maple Court · Unit 4B · Mar 2027 – Feb 2028', true, 0],
        ['Omar Owes · Maple Court · Unit 3 · Mar 2026 – Nov 2026', false, 185_000],
      ]);
      // A payment can also belong to a lease that is over and settled, but not to a draft.
      const every = await payableLeases(organizationId, {}, { ...options, settled: true });
      expect(every).toHaveLength(offered.length + 1);
      expect(every.find(({ id }) => !offered.some((lease) => lease.id === id))).toMatchObject({
        label: 'Eve Even · Maple Court · Unit 2 · Mar 2026 – Nov 2026',
        ...{ active: false, owesCents: 0 },
      });
      expect(
        await payableLeases(
          organizationId,
          { unit: { propertyId: property.id, number: '3' } },
          options,
        ),
      ).toHaveLength(1);
      expect(await payableLeases('somebody-else', {}, options)).toEqual([]);
    });
  });

  it('show up for the owner when their month was paid out before', async () => {
    await rolledBack(prisma, async (client) => {
      const { record, organizationId, property } = await home(client);
      const unsent = () => unsentPayouts(organizationId, now, {}, client);
      await record({ paidAt: d('2026-11-03') });
      // Nobody was ever paid from here, so nothing is waiting.
      expect(await unsent()).toEqual([]);
      const provider = new MockPaymentsProvider();
      await runOwnerPayouts(organizationId, '2026-11', { client, provider });
      expect(await unsent()).toEqual([]);

      await record({ paidAt: d('2026-11-28'), amountCents: 50_000 }, 'key-2');
      await record({ paidAt: d('2026-12-02'), amountCents: 20_000 }, 'key-3');
      expect(await unsent()).toEqual([
        { month: '2026-12', readyCents: 20_000 },
        { month: '2026-11', readyCents: 50_000 },
      ]);
      const shown = async (month: string) =>
        (await loadPaymentsOverview(organizationId, month, now, client)).unsent;
      expect(await shown('2026-12')).toEqual([{ month: '2026-11', readyCents: 50_000 }]);
      expect(await shown('2026-11')).toEqual([{ month: '2026-12', readyCents: 20_000 }]);
      expect(await unsentPayouts(organizationId, now, { propertyId: property.id }, client)).toEqual(
        await unsent(),
      );
      expect(await unsentPayouts(organizationId, now, { propertyId: 'other' }, client)).toEqual([]);

      await runOwnerPayouts(organizationId, '2026-11', { client, provider });
      expect(await unsent()).toEqual([{ month: '2026-12', readyCents: 20_000 }]);
    });
  });
});
