import type { PrismaClient } from '@prisma/client';
import { afterAll, describe, expect, it } from 'vitest';
import { connect } from '@/lib/db/connect';
import {
  ensureRentCharges,
  loadPaymentsOverview,
  refundPayment,
  runOwnerPayouts,
  unsentPayouts,
} from '@/lib/ledger';
import type { PaymentInput } from '@/lib/ledger/payment-input';
import {
  changeReceived,
  payableLeases,
  recordReceived,
  removeReceived,
} from '@/lib/ledger/received';
import { MockPaymentsProvider } from '@/lib/providers/mock';
import { notesOn } from './notes';
import { rolledBack } from './rolled-back';

/** Cash, checks and Zelle that a manager enters: recorded, put right and taken off again. */
const d = (day: string) => new Date(`${day}T00:00:00.000Z`);
const now = new Date('2026-12-22T15:00:00.000Z');

describe.skipIf(process.env.RUN_DB_INTEGRATION !== '1')('received payments (PostgreSQL)', () => {
  const prisma = connect();
  afterAll(() => prisma.$disconnect());

  /** A home let to Dana since March; its rent is on the ledger from November on. */
  async function home(client: PrismaClient) {
    const { id: organizationId } = await client.organization.create({ data: { name: 'Received' } });
    const property = await client.property.create({
      data: {
        organizationId,
        name: 'Maple Court',
        type: 'MULTI_UNIT',
        street: '1 Main',
        city: 'Austin',
        state: 'TX',
        postalCode: '78701',
      },
    });
    const let_ = async (number: string, name: string, change: object = {}) => {
      const unit = await client.unit.upsert({
        where: { propertyId_number: { propertyId: property.id, number } },
        update: {},
        create: { organizationId, propertyId: property.id, number },
      });
      const tenant = await client.tenant.create({ data: { organizationId, name } });
      return client.lease.create({
        data: {
          organizationId,
          unitId: unit.id,
          startDate: d('2026-03-01'),
          endDate: d('2027-02-28'),
          monthlyRent: '1850',
          deposit: '0',
          graceDays: 5,
          status: 'ACTIVE',
          tenants: { create: { tenantId: tenant.id, isPrimary: true } },
          ...change,
        },
      });
    };
    const lease = await let_('4B', 'Dana Ortiz');
    const charge = (leaseId: string, month: string) =>
      client.charge.create({
        data: {
          organizationId,
          leaseId,
          kind: 'RENT',
          amount: '1850',
          dueDate: d(`${month}-01`),
          description: `rent:${leaseId}:${month}`,
        },
      });
    for (const month of ['2026-11', '2026-12']) await charge(lease.id, month);
    const options = { client, now };
    const manager = { organizationId, name: 'Jordan Mills' };
    const record = (change: Partial<PaymentInput> & { addsFrom?: string } = {}, key = 'key-1') =>
      recordReceived(organizationId, { leaseId: lease.id, key }, { ...check, ...change }, options);
    const events = async () =>
      (await notesOn(client, { organizationId })).map(({ actorName, message }) => [
        actorName,
        message,
      ]);
    const rent = async () =>
      (
        await client.charge.findMany({
          where: { organizationId, kind: 'RENT' },
          orderBy: { dueDate: 'asc' },
        })
      ).map(({ dueDate }) => dueDate.toISOString().slice(0, 7));
    return {
      organizationId,
      property,
      lease,
      let_,
      charge,
      options,
      manager,
      record,
      events,
      rent,
    };
  }
  const check: PaymentInput = {
    amountCents: 185_000,
    paidAt: d('2026-12-03'),
    paidWith: 'CHECK',
    checkNumber: '1042',
    note: 'Dropped off',
  };
  const idOf = (saved: object) => (saved as { paymentId: string }).paymentId;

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

  it('go to a lease of this organization that can take money', async () => {
    await rolledBack(prisma, async (client) => {
      const { let_, options, organizationId, charge } = await home(client);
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
      await expect(record(even.id)).rejects.toMatchObject({
        message: 'Nothing is owed on this lease.',
        field: 'leaseId',
      });
      expect(await record(debtor.id)).toMatchObject({ duplicate: false });
      expect(await client.payment.count({ where: { organizationId } })).toBe(1);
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
        'This payment was refunded or removed.',
      );
    });
  });

  it('stay as they are when they were paid online, refunded or belong to somebody else', async () => {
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
      const refunded = idOf(await record());
      await refundPayment(
        { organizationId, paymentId: refunded, idempotencyKey: 'back' },
        { client, now },
      );
      const theirs = idOf(await stranger.record());
      for (const id of [online.id, refunded, theirs]) {
        await expect(changeReceived(manager, id, check, options)).rejects.toThrow(
          'This payment was refunded or removed.',
        );
        await expect(removeReceived(manager, id, options)).rejects.toThrow(
          'This payment was refunded or removed.',
        );
      }
      expect(await client.payment.count({ where: { organizationId } })).toBe(2);
      expect(await stranger.events()).toEqual([]);
      expect(await events()).toEqual([]);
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
