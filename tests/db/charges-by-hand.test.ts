import type { PrismaClient } from '@prisma/client';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { connect } from '@/lib/db/connect';
import { leaseLedger, loadPropertyLedger } from '@/lib/ledger';
import { addLateFees, setLateFees } from '@/lib/ledger/automatic-fees';
import { addCharge, changeCharge, endCharge } from '@/lib/ledger/charges';
import { lateFeeKey, readComing, rentKey } from '@/lib/ledger/core';
import type { NewChargeInput, OwnCharge } from '@/lib/ledger/payment-input';
import { payableLeases } from '@/lib/ledger/received';
import { ensureRentCharges, homeLeases } from '@/lib/ledger/store';
import { sendNotices } from '@/lib/notifications/run';
import { setNotice } from '@/lib/notifications/settings';
import { loadCollectionSeries } from '@/lib/returns/collected';
import { loadTenantPayView } from '@/lib/tenant-pay';
import { now, openBooks } from './books';
import { changeTo, seen } from './charges';
import { d } from './landlord';
import { rolledBack } from './rolled-back';

const outdated = 'This charge has changed. Reload the page.';
const petFee: NewChargeInput = {
  ...{ kind: 'OTHER', description: 'Pet fee' },
  ...{ dueDate: d('2026-12-10'), amountCents: 15_000 },
};
const day = (date: Date | null) => date && date.toISOString().slice(0, 10);

/** Dana's books, and what a manager does with the charges in them. */
async function books(client: PrismaClient) {
  const h = await openBooks(client);
  const { manager, options, lease } = h;
  const add = (change: Partial<NewChargeInput> = {}, key = 'charge-1', leaseId = lease.id) =>
    addCharge(manager, { leaseId, key }, { ...petFee, ...change }, { client });
  /** The ledger's row for a charge, or for rent that is still to come. */
  const row = async (id: string, at = now, leaseId = lease.id) =>
    leaseLedger(
      await client.lease.findUniqueOrThrow({
        where: { id: leaseId },
        include: { charges: true, payments: true, unit: { select: { leases: homeLeases } } },
      }),
      at,
    ).rows.find(({ chargeId }) => chargeId === id);
  const january = rentKey(lease.id, '2027-01');
  /** Changes rent to come as it is on the ledger by now. */
  const changeAhead = async (
    change: { amountCents?: number; payBy?: Date | null; reason?: string; was?: string },
    key = january,
    at = now,
  ) => {
    const { stamp: was, amountCents, payBy } = (await row(key, at))!;
    const input = { reason: null, own: null, was, amountCents, payBy, ...change };
    return changeCharge(manager, key, input, { client, now: at });
  };
  const kept = async () =>
    (await client.lease.findUniqueOrThrow({ where: { id: lease.id } })).comingRent;
  const said = async (leaseId = lease.id) =>
    (await h.events(leaseId)).map(([, message]) => message);
  const december = await client.charge.findFirstOrThrow({
    where: { leaseId: lease.id, description: rentKey(lease.id, '2026-12') },
  });
  const moreTime = (payBy: Date | null) =>
    changeTo(client, manager, december.id, 185_000, { payBy });
  return { ...h, options, add, row, january, changeAhead, kept, said, december, moreTime };
}

describe.skipIf(process.env.RUN_DB_INTEGRATION !== '1')('charges by hand (PostgreSQL)', () => {
  const prisma = connect();
  afterAll(() => prisma.$disconnect());

  it('are added once for each opening of the form', () =>
    rolledBack(prisma, async (client) => {
      const h = await books(client);
      const before = await h.owes();
      await h.add();
      await h.add();
      expect(await h.owes()).toBe(before + 15_000);
      expect(await h.row('charge-1')).toMatchObject({
        ...{ description: 'Pet fee', typeLabel: 'Fee', status: 'LATE', byHand: true },
        ...{ amountCents: 15_000, dueDate: d('2026-12-10') },
      });
      expect(await h.said()).toEqual(['Pet fee added: $150.00 · Due Dec 10, 2026']);
      // Something else was saved from that form before.
      await expect(h.add({ amountCents: 16_000 })).rejects.toThrow('This charge is saved already.');
      await h.add({ kind: 'LATE_FEE', description: null }, 'charge-2');
      expect(await h.said()).toContain('Late fee added: $150.00 · Due Dec 10, 2026');
    }));

  it('are only for a lease of their own that has begun', () =>
    rolledBack(prisma, async (client) => {
      const h = await books(client);
      // Just these words: an error of the database quotes the code around it.
      const changed = { message: 'This lease has changed. Reload the page.' };
      const draft = await h.let_('5C', 'Lee Moss', { status: 'DRAFT' });
      await expect(h.add({}, 'charge-1', draft.id)).rejects.toMatchObject(changed);
      const other = await openBooks(client);
      await expect(h.add({}, 'charge-1', other.lease.id)).rejects.toMatchObject(changed);
      // The id of a charge that isn't theirs is no way to it.
      await addCharge(other.manager, { leaseId: other.lease.id, key: 'theirs' }, petFee, h.options);
      await expect(h.add({}, 'theirs')).rejects.toThrow('This charge is saved already.');
      expect(await client.charge.count({ where: { description: 'Pet fee' } })).toBe(1);
      expect(await h.said()).toEqual([]);
    }));

  it('come on top for somebody who has left', () =>
    rolledBack(prisma, async (client) => {
      const h = await books(client);
      const over = await h.let_('5C', 'Olive Old', {
        ...{ status: 'ENDED', startDate: d('2026-01-01'), endDate: d('2026-10-31') },
        moveOutDate: d('2026-10-31'),
      });
      const payable = async () =>
        (await payableLeases(h.organizationId, {}, h.options)).map(({ id }) => id);
      expect(await payable()).not.toContain(over.id);
      const door = { description: 'Broken door', dueDate: d('2026-12-15'), amountCents: 24_000 };
      await h.add(door, 'door', over.id);
      const stayed = { description: 'Two more weeks', dueDate: d('2026-11-01') };
      await h.add({ ...stayed, kind: 'RENT', amountCents: 90_000 }, 'stayed', over.id);
      expect(await h.owes(over.id)).toBe(114_000);
      expect(await payable()).toContain(over.id);
      const { groups, endedBalanceCents } = await loadPropertyLedger(
        h.organizationId,
        { propertyId: h.property.id },
        now,
        client,
      );
      expect(endedBalanceCents).toBe(114_000);
      expect(groups.find(({ leaseId }) => leaseId === over.id)?.rows).toHaveLength(2);
      // It can be put right and taken off there like anywhere.
      await changeTo(client, h.manager, 'door', 20_000);
      await endCharge(
        h.manager,
        'stayed',
        { was: await seen(client, 'stayed'), reason: null },
        h.options,
      );
      expect(await h.owes(over.id)).toBe(20_000);
      expect(await h.said(over.id)).toHaveLength(4);
    }));

  it('can be changed in every part', () =>
    rolledBack(prisma, async (client) => {
      const h = await books(client);
      await h.add();
      const own: OwnCharge = { kind: 'LATE_FEE', description: 'Late', dueDate: d('2026-12-20') };
      const edit = (
        amountCents: number,
        change: Partial<OwnCharge>,
        reason: string | null = null,
      ) =>
        changeTo(client, h.manager, 'charge-1', amountCents, {
          own: { ...own, ...change },
          reason,
        });
      await edit(7_500, {}, 'Wrong form');
      expect(await h.row('charge-1')).toMatchObject({
        ...{ description: 'Late', typeLabel: 'Late fee', kind: 'LATE_FEE' },
        ...{ amountCents: 7_500, originalCents: 15_000, dueDate: d('2026-12-20') },
      });
      // Nothing but its name, and then nothing at all.
      await edit(7_500, { description: 'Second notice' });
      await edit(7_500, { description: 'Second notice' }, 'No reason');
      // Its first amount is no change any more.
      await edit(15_000, { description: 'Second notice' });
      const { originalAmount } = await client.charge.findUniqueOrThrow({
        where: { id: 'charge-1' },
      });
      expect(originalAmount).toBeNull();
      expect(await h.said()).toEqual([
        'Pet fee added: $150.00 · Due Dec 10, 2026',
        'Pet fee changed: $150.00 → $75.00 · Pet fee → Late · Fee → Late fee · ' +
          'Due Dec 10, 2026 → Dec 20, 2026 · Wrong form',
        'Late changed: Late → Second notice · Due Dec 20, 2026',
        'Second notice changed: $75.00 → $150.00 · Due Dec 20, 2026',
      ]);
      // What the lease charges keeps its name, its type and its day.
      const rent = await seen(client, h.december.id);
      await changeTo(client, h.manager, h.december.id, 185_000, { own });
      expect(await seen(client, h.december.id)).toBe(rent);
      expect(await h.said()).toHaveLength(4);
    }));

  it('let somebody pay later, who isn’t late until then', () =>
    rolledBack(prisma, async (client) => {
      const h = await books(client);
      expect(await h.row(h.december.id)).toMatchObject({ status: 'LATE' });
      for (const [payBy, why] of [
        [d('2026-11-30'), 'This is before it is due.'],
        [d('2036-12-15'), 'This is more than a year after it is due.'],
      ] as const)
        await expect(h.moreTime(payBy)).rejects.toMatchObject({ message: why, field: 'payBy' });
      // The day it is due on is no more time.
      await h.moreTime(d('2026-12-01'));
      expect(await h.said()).toEqual([]);

      await h.moreTime(d('2026-12-28'));
      expect(await h.row(h.december.id)).toMatchObject({ status: 'DUE', payBy: d('2026-12-28') });
      expect(await h.row(h.december.id, d('2026-12-29'))).toMatchObject({ status: 'LATE' });
      await h.moreTime(d('2027-01-05'));
      await h.moreTime(null);
      expect(await h.row(h.december.id)).toMatchObject({ status: 'LATE', payBy: null });
      expect(await h.said()).toEqual([
        'December rent changed: Pay by Dec 28, 2026 · Due Dec 1, 2026',
        'December rent changed: Pay by Dec 28, 2026 → Jan 5, 2027 · Due Dec 1, 2026',
        'December rent changed: Pay by Jan 5, 2027 → Dec 1, 2026 · Due Dec 1, 2026',
      ]);
    }));

  it('take back a late fee that came too early then, and add it once it is late', () =>
    rolledBack(prisma, async (client) => {
      const h = await books(client);
      const { organizationId, lease } = h;
      const at = (time: string) => new Date(`2026-12-${time}:00Z`);
      await client.lease.update({
        where: { id: lease.id },
        data: { lateFee: '75', eSignStatus: 'SIGNED' },
      });
      await client.charge.updateMany({
        where: { organizationId },
        data: { createdAt: at('01T01:00') },
      });
      await setLateFees(organizationId, true, { client, now: at('01T02:00') });
      const round = (now: Date) => addLateFees(organizationId, { client, now });
      const fee = () =>
        client.charge.findFirst({ where: { description: lateFeeKey(lease.id, '2026-12') } });
      expect(await round(at('08T12:00'))).toBe(1);
      expect(day((await fee())!.dueDate)).toBe('2026-12-07');
      // They had until the 6th anyway.
      await h.moreTime(d('2026-12-04'));
      expect(day((await fee())!.dueDate)).toBe('2026-12-07');
      await h.moreTime(d('2026-12-15'));
      expect(await fee()).toBeNull();
      expect((await h.said()).at(-1)).toBe(
        'December late fee removed: $75.00 · Rent can be paid by Dec 15, 2026',
      );
      expect(await round(at('16T11:00'))).toBe(0);
      expect(await round(at('17T12:30'))).toBe(1);
      expect(day((await fee())!.dueDate)).toBe('2026-12-16');
      // Paid by then after all, it goes again.
      await h.record({ amountCents: 370_000, paidAt: d('2026-12-14') });
      expect(await fee()).toBeNull();
    }));

  it('add a late fee long after the rent was due, and take it back with that rent', () =>
    rolledBack(prisma, async (client) => {
      const h = await books(client);
      const { organizationId, lease } = h;
      const first = new Date('2026-12-01T01:00:00Z');
      await client.lease.update({ where: { id: lease.id }, data: { lateFee: '75' } });
      await client.charge.updateMany({ where: { organizationId }, data: { createdAt: first } });
      await setLateFees(organizationId, true, { client, now: new Date('2026-12-01T02:00:00Z') });
      await h.moreTime(d('2027-01-25'));
      const round = (time: string) =>
        addLateFees(organizationId, { client, now: new Date(`2027-01-${time}:00Z`) });
      // January's own is late by then, and was too late for a fee.
      expect(await round('26T11:00')).toBe(0);
      expect(await round('26T12:30')).toBe(1);
      const fees = () => client.charge.findMany({ where: { organizationId, automatic: true } });
      expect((await fees()).map(({ description, dueDate }) => [description, day(dueDate)])).toEqual(
        [[lateFeeKey(lease.id, '2026-12'), '2027-01-26']],
      );
      const was = await seen(client, h.december.id);
      await endCharge(h.manager, h.december.id, { was, reason: null }, h.options);
      expect(await fees()).toEqual([]);
    }));

  it('change rent before it is due, which is charged that way then', () =>
    rolledBack(prisma, async (client) => {
      const h = await books(client);
      await h.record({ amountCents: 370_000 });
      await h.changeAhead({ amountCents: 170_000, reason: 'Heating was out' });
      expect(await h.kept()).toEqual({ [h.january]: { amount: '1700.00', payBy: null } });
      expect(await h.row(h.january)).toMatchObject({
        ...{ derived: true, amountCents: 170_000, originalCents: 185_000, status: 'SCHEDULED' },
      });
      const due = async (at: Date, months: number) =>
        (await loadCollectionSeries(h.organizationId, at, months, client)).map(
          ({ dueCents }) => dueCents,
        );
      expect(await due(d('2027-01-10'), 2)).toEqual([185_000, 170_000]);
      await h.changeAhead({ payBy: d('2027-01-15') });
      // A tenant sees it that way, too.
      const { tenantId } = await client.leaseTenant.findFirstOrThrow({
        where: { leaseId: h.lease.id },
      });
      const view = await loadTenantPayView(h.organizationId, tenantId, now, client);
      const { dueDate, dueBy, totalDueCents } = view!.amountDue;
      expect([day(dueDate), day(dueBy), totalDueCents]).toEqual([
        ...['2027-01-01', '2027-01-15'],
        170_000,
      ]);
      // They had looked at it before their tenant's page put it on the ledger.
      const charge = await client.charge.findFirstOrThrow({ where: { description: h.january } });
      expect([Number(charge.amount), Number(charge.originalAmount), day(charge.payBy)]).toEqual([
        ...[1700, 1850],
        '2027-01-15',
      ]);
      const { stamp: was } = (await h.row(charge.id))!;
      const input = { was, reason: null, own: null, amountCents: 160_000, payBy: null };
      await changeCharge(h.manager, h.january, input, h.options);
      // From here on its charge says it.
      expect(await h.kept()).toBeNull();
      expect(await due(d('2027-01-10'), 2)).toEqual([185_000, 160_000]);
      expect(await h.said()).toEqual([
        'January rent changed: $1,850.00 → $1,700.00 · Due Jan 1, 2027 · Heating was out',
        'January rent changed: Pay by Jan 15, 2027 · Due Jan 1, 2027',
        'January rent changed: $1,700.00 → $1,600.00 · Pay by Jan 15, 2027 → Jan 1, 2027 · ' +
          'Due Jan 1, 2027',
      ]);
    }));

  it('let rent to come go, and bring it back', () =>
    rolledBack(prisma, async (client) => {
      const h = await books(client);
      const february = rentKey(h.lease.id, '2027-02');
      const end = async (key: string) =>
        endCharge(h.manager, key, { was: (await h.row(key))!.stamp, reason: null }, h.options);
      await end(h.january);
      await end(h.january);
      expect(await h.row(h.january)).toMatchObject({ status: 'WAIVED', derived: true });
      const posted = async (at: string) => {
        await ensureRentCharges(h.organizationId, new Date(`${at}T15:00:00Z`), client);
        const rows = await client.charge.findMany({
          where: { leaseId: h.lease.id, dueDate: { gte: d('2027-01-01') } },
          orderBy: { dueDate: 'asc' },
        });
        return rows.map(({ amount, originalAmount }) => [Number(amount), Number(originalAmount)]);
      };
      expect(await posted('2027-01-02')).toEqual([[0, 1850]]);
      await h.changeAhead({ amountCents: 100_000 }, february, d('2027-01-02'));
      expect([...readComing(await h.kept())!.keys()]).toEqual([h.january, february]);
      // As the lease has it, there is nothing to keep, or to charge otherwise.
      await h.changeAhead({ amountCents: 185_000 }, february, d('2027-01-02'));
      expect([...readComing(await h.kept())!.keys()]).toEqual([h.january]);
      expect(await posted('2027-02-02')).toEqual([
        [0, 1850],
        [1850, 0],
      ]);
      expect(await h.said()).toEqual([
        'January rent waived: $1,850.00 · Due Jan 1, 2027',
        'February rent changed: $1,850.00 → $1,000.00 · Due Feb 1, 2027',
        'February rent changed: $1,000.00 → $1,850.00 · Due Feb 1, 2027',
      ]);
    }));

  it('refuse rent to come that isn’t as they saw it, or isn’t theirs', () =>
    rolledBack(prisma, async (client) => {
      const h = await books(client);
      const { stamp: was } = (await h.row(h.january))!;
      const seen_ = { was, reason: null };
      const input = { ...seen_, own: null, amountCents: 0, payBy: null };
      const stranger = (await openBooks(client)).manager;
      for (const [editor, key] of [
        [stranger, h.january],
        // Longer ahead than the ledger shows, and after the lease is over.
        [h.manager, rentKey(h.lease.id, '2027-05')],
        [h.manager, `rent:nobody:2027-01`],
      ] as const) {
        await expect(changeCharge(editor, key, input, h.options)).rejects.toThrow(outdated);
        await expect(endCharge(editor, key, seen_, h.options)).rejects.toThrow(outdated);
      }
      await h.changeAhead({ amountCents: 170_000 });
      await expect(changeCharge(h.manager, h.january, input, h.options)).rejects.toThrow(outdated);
      expect(await h.said()).toHaveLength(1);
    }));

  it('can wait for the tenant, too', () =>
    rolledBack(prisma, async (client) => {
      const h = await books(client);
      const { organizationId } = h;
      const { tenantId } = await client.leaseTenant.findFirstOrThrow({
        where: { leaseId: h.lease.id },
      });
      const view = async (at = now) =>
        (await loadTenantPayView(organizationId, tenantId, at, client))!;
      await h.changeAhead({ payBy: d('2027-01-15') });
      // What comes next, while there is rent from before.
      expect((await view()).next).toEqual({ dueDate: d('2027-01-15'), amountCents: 185_000 });
      // It is charged once that is paid, and waits beside what is due.
      await h.record({ amountCents: 370_000 });
      expect((await view()).amountDue.dueBy).toEqual(d('2027-01-15'));
      await h.add();
      const { amountDue, later } = await view();
      expect([amountDue.totalDueCents, later]).toEqual([
        15_000,
        [{ dueDate: d('2027-01-15'), cents: 185_000 }],
      ]);
      // What is left of a lease that is over isn't late until then.
      const over = await h.let_('5C', 'Dana Ortiz', {
        ...{ status: 'ENDED', startDate: d('2026-01-01'), endDate: d('2026-02-28') },
        moveOutDate: d('2026-02-28'),
      });
      await client.leaseTenant.deleteMany({ where: { leaseId: over.id } });
      await client.leaseTenant.create({ data: { organizationId, leaseId: over.id, tenantId } });
      const february = await h.charge(over.id, '2026-02');
      await changeTo(client, h.manager, february.id, 185_000, { payBy: d('2026-12-28') });
      expect((await view()).alsoDueCents).toBe(0);
      expect((await view(d('2026-12-28'))).alsoDueCents).toBe(185_000);
    }));

  it('are asked for in time, by the day they can be paid by', () =>
    rolledBack(prisma, async (client) => {
      const h = await books(client);
      const { organizationId } = h;
      await h.record({ amountCents: 185_000 });
      const { tenantId } = await client.leaseTenant.findFirstOrThrow({
        where: { leaseId: h.lease.id },
      });
      const email = `dana-${organizationId}@example.test`;
      await client.tenant.update({ where: { id: tenantId }, data: { email } });
      await client.user.create({
        data: {
          ...{ organizationId, name: 'Jordan Mills', role: 'MANAGER' },
          email: `jordan-${organizationId}@example.test`,
        },
      });
      const who = { organizationId, subjectId: 'jordan' };
      const first = new Date('2026-12-01T08:00:00Z');
      for (const kind of ['RENT_DUE', 'RENT_LATE'] as const)
        await setNotice(who, kind, true, { client, now: first });
      await client.charge.updateMany({ where: { organizationId }, data: { createdAt: first } });
      const channel = {
        mode: 'sandbox',
        origin: 'https://rentals.example',
        transport: { name: 'mock', send: vi.fn() },
      } as const;
      const mails = () =>
        client.emailDelivery.findMany({
          where: { organizationId, kind: { in: ['RENT_DUE', 'RENT_LATE'] } },
          orderBy: { subject: 'asc' },
        });
      const sent = async (at: string) => {
        await sendNotices(organizationId, channel, { client, now: new Date(`${at}T16:00:00Z`) });
        return (await mails()).map(({ subject }) => subject);
      };
      await h.moreTime(d('2026-12-18'));
      expect(await sent('2026-12-08')).toEqual([]);
      const soon = expect.stringMatching(/^Rent for .+ is due December 18$/);
      const late = expect.stringMatching(/^Rent for .+ is late$/);
      expect(await sent('2026-12-15')).toEqual([soon]);
      expect(await sent('2026-12-18')).toEqual([soon]);
      expect(await sent('2026-12-19')).toEqual([soon, late]);
      // Given a few days more, they are told again.
      await h.moreTime(d('2026-12-24'));
      expect(await sent('2026-12-20')).toHaveLength(2);
      expect(await sent('2026-12-22')).toContainEqual(expect.stringContaining('due December 24'));
      // January's is announced before it is on the ledger, and as it was changed ahead.
      await h.record({ amountCents: 185_000 }, 'key-2');
      await h.changeAhead({ amountCents: 170_000 });
      expect(await sent('2026-12-29')).toContainEqual(expect.stringContaining('due January 1'));
      const january = (await mails()).find(({ subject }) => subject.endsWith('due January 1'))!;
      expect(january.body).toContain('$1,700');
      expect(january.body).not.toContain('$1,850');
    }));
});
