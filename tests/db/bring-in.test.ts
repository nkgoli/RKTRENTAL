import type { PrismaClient } from '@prisma/client';
import { afterAll, describe, expect, it } from 'vitest';
import { connect } from '@/lib/db/connect';
import { applyLateFee, refundPayment } from '@/lib/ledger';
import { heldPaymentRef } from '@/lib/ledger/core';
import { leaseLedger } from '@/lib/ledger/property-ledger';
import { recordReceived, removeReceived } from '@/lib/ledger/received';
import { homeLeases, ownerPayouts, toLedgerCharge } from '@/lib/ledger/store';
import { openTenantAccount } from '@/lib/auth/accounts';
import { addNote, removeEntry, startReport } from '@/lib/condition/store';
import { saveDeduction } from '@/lib/deposits/store';
import { bringInLease, isRemovable, leavingWith, removeBroughtIn } from '@/lib/leases/bring-in';
import type { SignedLease } from '@/lib/leases/bring-in-fields';
import { chargeFrom, earlierStarts } from '@/lib/leases/monthly';
import { updateLeaseTerms, type Terms } from '@/lib/leases/service';
import { loadTenantPayView } from '@/lib/tenant-pay';
import { createLandlord, d } from './landlord';
import { rolledBack } from './rolled-back';

const now = new Date('2026-12-22T15:00:00.000Z');
const day = (date: Date | null) => date?.toISOString().slice(0, 10);
const alex = { name: 'Alex Rivera', email: 'alex@example.test', phone: '(512) 555-0142' };
const sam = { name: 'Sam Rivera', email: null, phone: null };

/** Two years from September 2025, with the deposit and all rent so far settled without the app. */
const signed: SignedLease = {
  tenants: [alex, sam],
  startDate: d('2025-09-01'),
  endDate: d('2027-08-31'),
  term: 'FIXED',
  monthlyRent: '1850.00',
  rentDueDay: 1,
  chargedFrom: d('2027-01-01'),
  deposit: '1500.00',
  depositPaid: true,
  lateFee: '75.00',
  graceDays: 5,
};

describe.skipIf(process.env.RUN_DB_INTEGRATION !== '1')('leases signed elsewhere', () => {
  const prisma = connect();
  afterAll(() => prisma.$disconnect());

  async function landlord(client: PrismaClient) {
    const h = await createLandlord(client, now);
    const { organizationId } = h;
    const unitId = await h.home();
    await client.unit.update({ where: { id: unitId }, data: { status: 'VACANT' } });
    const add = async (change: Partial<SignedLease> = {}, home = unitId, at = now) =>
      (
        await bringInLease(organizationId, home, { ...signed, ...change }, 'Jordan Mills', {
          client,
          now: at,
        })
      ).leaseId;
    const read = async (leaseId: string) => {
      const lease = await client.lease.findUniqueOrThrow({
        where: { id: leaseId },
        include: {
          charges: true,
          payments: true,
          tenants: { include: { tenant: true }, orderBy: { isPrimary: 'desc' } },
          unit: { select: { status: true, leases: homeLeases } },
        },
      });
      return { ...lease, ledger: leaseLedger(lease, now) };
    };
    const charges = async (leaseId: string) =>
      (await read(leaseId)).charges
        .sort((a, b) => a.dueDate.getTime() - b.dueDate.getTime())
        .map(({ description, dueDate, amount }) => [
          description!.replace(`:${leaseId}`, ''),
          day(dueDate),
          Number(amount),
        ]);
    const change = async (leaseId: string, over: Partial<Terms>, at = now) => {
      const { startDate, endDate, monthlyRent, deposit, lateFee, graceDays } = await read(leaseId);
      const terms = {
        startDate,
        endDate,
        monthlyRent: String(monthlyRent),
        deposit: String(deposit),
        lateFee: String(lateFee),
        graceDays,
        ...over,
      };
      await updateLeaseTerms(organizationId, leaseId, terms, client, at);
    };
    return { ...h, unitId, add, read, charges, change };
  }

  it('charges nothing from before the chosen day, and has the deposit', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlord(client);
      const id = await h.add();
      const lease = await h.read(id);
      expect(lease).toMatchObject({
        status: 'ACTIVE',
        eSignStatus: 'SIGNED_ELSEWHERE',
        chargedFrom: d('2027-01-01'),
        unit: { status: 'OCCUPIED' },
      });
      expect(lease.tenants.map(({ tenant, isPrimary }) => [tenant.name, isPrimary])).toEqual([
        ['Alex Rivera', true],
        ['Sam Rivera', false],
      ]);
      expect(await h.charges(id)).toEqual([['setup:deposit', '2025-08-31', 1500]]);
      expect(lease.payments).toMatchObject([
        { status: 'SUCCEEDED', paidAt: d('2025-08-31'), providerReference: heldPaymentRef(id) },
      ]);
      expect(lease.ledger.balanceCents).toBe(0);
      const said = await client.leaseEvent.findMany({ where: { leaseId: id } });
      expect(said).toMatchObject([
        { kind: 'CREATED', message: 'Signed lease added', actorName: 'Jordan Mills' },
      ]);
      // The tenant can pay what comes next, and sees what was paid.
      const [{ tenantId }] = lease.tenants;
      const view = await loadTenantPayView(h.organizationId, tenantId, now, client);
      expect(view!.amountDue).toMatchObject({
        totalDueCents: 185_000,
        dueDate: d('2027-01-01'),
        creditCents: 0,
      });
      expect(view!.receipts).toMatchObject([
        { label: 'Security deposit', statusLabel: 'Paid', date: d('2025-08-31') },
      ]);
      // January's rent is there since the tenant looked. The next comes with its month, once.
      expect(await h.post()).toBe(0);
      const later = new Date('2027-02-03T15:00:00.000Z');
      expect(await h.post(later)).toBe(1);
      expect(await h.post(later)).toBe(0);
      expect(await h.rent(id)).toEqual(['2027-01-01', '2027-02-01']);
    }));

  it('charges months gone by where rent for them is still open', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlord(client);
      const id = await h.add({ chargedFrom: d('2026-11-01') });
      expect(await h.rent(id)).toEqual(['2026-11-01', '2026-12-01']);
      // The deposit is settled with its own money.
      expect((await h.read(id)).ledger.balanceCents).toBe(2 * 185_000);
      const { organizationId } = h;
      const late = { organizationId, leaseId: id, month: '2026-11', asOf: now };
      expect(await applyLateFee(late, client)).toMatchObject({ eligible: true });
      await h.pay(id, '1850.00', '2026-12-22');
      expect((await h.read(id)).ledger.balanceCents).toBe(185_000 + 7_500);
    }));

  it('charges the first days of a lease from this month', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlord(client);
      const from = d('2026-12-10');
      const id = await h.add({ startDate: from, chargedFrom: from, depositPaid: false });
      expect(await h.charges(id)).toEqual([
        ['prorated:2026-12-10', '2026-12-10', 1312.9],
        ['setup:deposit', '2026-12-10', 1500],
      ]);
      // Not where rent begins with the next month.
      const other = await h.home();
      const later = await h.add(
        { startDate: from, chargedFrom: d('2027-01-01'), tenants: [sam] },
        other,
      );
      expect(await h.charges(later)).toEqual([['setup:deposit', '2026-12-09', 1500]]);
    }));

  it('takes a lease that has yet to start', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlord(client);
      const terms = { startDate: d('2027-02-01'), endDate: d('2028-01-31'), chargedFrom: null };
      const id = await h.add(terms);
      expect(await h.charges(id)).toEqual([['setup:deposit', '2026-12-22', 1500]]);
      const other = await h.add({ ...terms, depositPaid: false, tenants: [sam] }, await h.home());
      expect(await h.charges(other)).toEqual([['setup:deposit', '2027-02-01', 1500]]);
      await h.post(d('2027-02-02'));
      expect(await h.rent(id)).toEqual(['2027-02-01']);
      expect(await h.rent(other)).toEqual(['2027-02-01']);
    }));

  it('knows tenants by their email, and keeps two people apart', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlord(client);
      const { organizationId } = h;
      const known = await client.tenant.create({
        data: { organizationId, name: 'Alex  Rivera', email: ' Alex@example.test ' },
      });
      const id = await h.add({ tenants: [alex] });
      expect((await h.read(id)).tenants).toMatchObject([
        { tenantId: known.id, tenant: { phone: '(512) 555-0142' } },
      ]);
      const other = await h.home();
      const names = () => client.tenant.count({ where: { organizationId } });
      const before = await names();
      await expect(
        h.add({ tenants: [sam, { ...alex, name: 'Kim Cole' }] }, other),
      ).rejects.toMatchObject({ message: 'Alex  Rivera has this email.', field: 'email1' });
      expect(await names()).toBe(before);
      // Another landlord's tenant is nobody here.
      const theirs = await landlord(client);
      const lease = await theirs.add({ tenants: [{ ...alex, name: 'Kim Cole' }] });
      expect((await theirs.read(lease)).tenants[0].tenantId).not.toBe(known.id);
    }));

  it('needs a home of this landlord that is free', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlord(client);
      await h.add();
      await expect(h.add({ tenants: [sam] })).rejects.toThrow(
        'This unit already has an active lease during those dates.',
      );
      const theirs = await landlord(client);
      await expect(h.add({ tenants: [sam] }, theirs.unitId)).rejects.toThrow('Unit not found');
      expect(await client.tenant.count({ where: { organizationId: h.organizationId } })).toBe(2);
      expect(await client.lease.count({ where: { unitId: theirs.unitId } })).toBe(0);
    }));

  it('comes after everybody who has left the home', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlord(client);
      const { organizationId, unitId } = h;
      const end = (moveOutDate: Date | null, status: 'ENDED' | 'TERMINATED' = 'ENDED') => ({
        ...{ unitId, status, moveOutDate, tenantId: undefined },
        ...{ startDate: d('2025-12-01'), endDate: d('2026-11-30'), term: 'FIXED' as const },
      });
      // Called off before its first day, so nobody lived there under it.
      await h.lease({ ...end(d('2025-11-20'), 'TERMINATED'), endDate: d('2027-11-30') });
      const kim = await h.lease({ ...end(null), tenantId: await h.tenant('Kim Cole') });
      const early = { startDate: d('2026-11-29'), chargedFrom: null };
      await expect(h.add(early)).rejects.toMatchObject({
        message: 'Kim Cole’s lease ended Nov 30, 2026.',
        field: 'startDate',
      });
      expect(await client.tenant.count({ where: { organizationId, name: alex.name } })).toBe(1);
      // They moved out before that.
      await client.lease.update({
        where: { id: kim.id },
        data: { moveOutDate: d('2026-11-15') },
      });
      const id = await h.add({ ...early, chargedFrom: d('2027-01-01') });
      // It can't be moved there later on either, and everything else can still be put right.
      await expect(h.change(id, { startDate: d('2026-11-14') })).rejects.toMatchObject({
        message: 'Kim Cole’s lease ended Nov 15, 2026.',
        field: 'startDate',
      });
      await h.change(id, { startDate: d('2026-11-15'), lateFee: '50.00' });
      expect(day((await h.read(id)).startDate)).toBe('2026-11-15');
    }));

  it('can still charge for earlier months later on', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlord(client);
      const id = await h.add();
      const lease = await h.read(id);
      const starts = earlierStarts(lease, lease.charges.map(toLedgerCharge), now);
      expect(JSON.stringify(starts)).toContain('2026-12-01');
      await chargeFrom(h.organizationId, id, '2026-12-01', 'Jordan Mills', { client, now });
      expect(await h.rent(id)).toEqual(['2026-12-01']);
      expect((await h.read(id)).chargedFrom).toEqual(d('2026-12-01'));
      expect(await h.post()).toBe(0);
      // A payment from before that brings no rent of its own.
      const { organizationId } = h;
      const input = {
        amountCents: 185_000,
        paidAt: d('2026-10-03'),
        paidWith: 'CHECK' as const,
        checkNumber: null,
        note: null,
      };
      const saved = await recordReceived(organizationId, { leaseId: id, key: 'one' }, input, {
        client,
        now,
      });
      expect(saved).not.toHaveProperty('adds');
      expect((await h.read(id)).ledger.balanceCents).toBe(0);
    }));

  it('follows what is put right', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlord(client);
      const id = await h.add({ chargedFrom: d('2026-12-01') });
      await h.change(id, { deposit: '1850.00' });
      expect((await h.read(id)).ledger.balanceCents).toBe(185_000);
      expect(await h.charges(id)).toEqual([
        ['setup:deposit', '2025-08-31', 1850],
        ['rent:2026-12', '2026-12-01', 1850],
      ]);
      // Its first day was wrong as well: the deposit still comes before the first rent.
      await h.change(id, { startDate: d('2025-08-01') });
      const [{ paidAt }] = (await h.read(id)).payments;
      expect(paidAt).toEqual(d('2025-07-31'));
      expect((await h.charges(id))[0]).toEqual(['setup:deposit', '2025-07-31', 1850]);
      await h.change(id, { deposit: '0.00' });
      expect(await h.charges(id)).toEqual([['rent:2026-12', '2026-12-01', 1850]]);
      expect((await h.read(id)).payments).toEqual([]);
      await h.change(id, { deposit: '900.00' });
      expect((await h.read(id)).ledger.balanceCents).toBe(185_000);
    }));

  it('charges rent from its first day on also when that is another one', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlord(client);
      const from = d('2026-12-10');
      const id = await h.add({ startDate: from, chargedFrom: from });
      await h.change(id, { startDate: d('2026-12-05') });
      expect((await h.read(id)).chargedFrom).toEqual(d('2026-12-05'));
      const sum = async () =>
        (await h.charges(id))
          .filter(([key]) => /^(rent|prorated)/.test(String(key)))
          .reduce((total, [, , amount]) => total + Math.round(Number(amount) * 100), 0);
      expect(await sum()).toBe(Math.round((185_000 * 27) / 31));
      // Months gone by are only charged when somebody says so.
      await h.change(id, { startDate: d('2026-10-01') });
      await h.post();
      expect((await h.rent(id)).every((due) => due >= '2026-12-01')).toBe(true);
    }));

  it('leaves a deposit alone once some of it went back', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlord(client);
      const { organizationId } = h;
      const id = await h.add();
      const [{ id: paymentId }] = (await h.read(id)).payments;
      await refundPayment(
        { organizationId, paymentId, amountCents: 50_000, idempotencyKey: 'half' },
        { client, now },
      );
      await h.change(id, { deposit: '1850.00' });
      expect((await h.charges(id))[0]).toEqual(['setup:deposit', '2025-08-31', 1500]);
    }));

  it('is no money that came in for the owner', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlord(client);
      const { organizationId } = h;
      const owner = await client.user.create({
        data: { organizationId, role: 'OWNER', name: 'Olive Owner', email: 'olive@example.test' },
      });
      await client.property.updateMany({ where: { organizationId }, data: { ownerId: owner.id } });
      const id = await h.add({ startDate: d('2026-12-10'), chargedFrom: d('2027-01-01') });
      const sent = async () =>
        (await ownerPayouts(organizationId, '2026-12', client)).map((row) => row.readyCents);
      expect(await sent()).toEqual([0]);
      await h.pay(id, '1850.00', '2026-12-20');
      expect(await sent()).toEqual([185_000]);
    }));

  it('can be removed until something else happened with it', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlord(client);
      const { organizationId, unitId } = h;
      const known = await h.tenant('Kim Cole');
      await client.tenant.update({ where: { id: known }, data: { email: 'kim@example.test' } });
      await client.tenantNote.create({
        data: { organizationId, tenantId: known, authorName: 'Jordan', body: 'Has a dog.' },
      });
      const kim = { name: 'Kim Cole', email: 'kim@example.test', phone: null };
      const id = await h.add({ tenants: [alex, kim], chargedFrom: d('2026-12-01') });
      await client.document.create({
        data: {
          organizationId,
          leaseId: id,
          kind: 'LEASE',
          name: 'Lease.pdf',
          storageKey: `${id}-lease`,
          sizeBytes: 10,
          mimeType: 'application/pdf',
        },
      });
      expect(await isRemovable(organizationId, id, client)).toBe(true);
      // Nobody else can.
      const theirs = await landlord(client);
      await expect(
        removeBroughtIn(theirs.organizationId, id, { client, removeBytes: async () => {} }),
      ).rejects.toThrow('This lease was removed already.');

      const { id: rent } = await h.pay(id, '1850.00', '2026-12-20');
      await client.payment.update({ where: { id: rent }, data: { providerReference: 'manual:a' } });
      expect(await isRemovable(organizationId, id, client)).toBe(false);
      await expect(removeBroughtIn(organizationId, id, { client })).rejects.toThrow('in use');
      await removeReceived({ organizationId, name: 'Jordan Mills' }, rent, { client });

      // So does what somebody has kept of the day they moved in. Looking at it doesn't.
      const jordan = { organizationId, side: 'LANDLORD', id: 'jordan', name: 'Jordan' } as const;
      const report = await startReport(jordan, id, 'MOVE_IN', { client, now });
      expect(await isRemovable(organizationId, id, client)).toBe(true);
      const { id: room } = await client.conditionRoom.findFirstOrThrow({
        where: { reportId: report },
      });
      const note = await addNote(jordan, room, 'Scratch on the door', { client, now });
      expect(await isRemovable(organizationId, id, client)).toBe(false);
      await removeEntry(jordan, note, { client, now });

      const gone: string[] = [];
      const removed = await removeBroughtIn(organizationId, id, {
        client,
        removeBytes: async (key) => void gone.push(key),
      });
      expect(removed.unitId).toBe(unitId);
      expect(gone).toEqual([`${id}-lease`]);
      const where = { organizationId };
      expect(await client.lease.count({ where })).toBe(0);
      expect(await client.charge.count({ where })).toBe(0);
      expect(await client.payment.count({ where })).toBe(0);
      expect(await client.conditionReport.count({ where })).toBe(0);
      expect((await client.tenant.findMany({ where })).map(({ name }) => name)).toEqual([
        'Kim Cole',
      ]);
      expect(await client.unit.findUniqueOrThrow({ where: { id: unitId } })).toMatchObject({
        status: 'VACANT',
      });
      // The home can have it again.
      await h.add();
    }));

  it('takes a login along that nobody has used, and leaves one that somebody has', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlord(client);
      const { organizationId } = h;
      const kim = { name: 'Kim Cole', email: 'kim@example.test', phone: null };
      const id = await h.add({ tenants: [alex, kim, sam] });
      const people = (await h.read(id)).tenants.map(({ tenant }) => tenant);
      const logins = [];
      for (const { id: tenantId, email } of people)
        if (email)
          logins.push(await openTenantAccount(client as never, organizationId, tenantId, {}));
      // Kim has chosen a password.
      await client.user.update({ where: { id: logins[1].id }, data: { passwordHash: 'kims' } });
      const names = async () =>
        (await leavingWith(organizationId, id, client)).map(
          (one) => people.find((tenant) => tenant.id === one.id)!.name,
        );
      expect((await names()).sort()).toEqual(['Alex Rivera', 'Sam Rivera']);
      // Nobody of another landlord goes.
      const theirs = await landlord(client);
      expect(await leavingWith(theirs.organizationId, id, client)).toEqual([]);
      // Nor somebody who was written to.
      const { id: samId } = people.find(({ name }) => name === 'Sam Rivera')!;
      const { id: talk } = await client.conversation.create({
        data: { organizationId, members: samId, tenants: { create: { tenantId: samId } } },
      });
      expect(await names()).toEqual(['Alex Rivera']);
      await client.conversation.delete({ where: { id: talk } });

      await removeBroughtIn(organizationId, id, { client, removeBytes: async () => {} });
      const where = { organizationId };
      expect(await client.user.findMany({ where, select: { name: true } })).toEqual([
        { name: 'Kim Cole' },
      ]);
      expect(await client.tenant.findMany({ where, select: { name: true } })).toEqual([
        { name: 'Kim Cole' },
      ]);
      // Entered again, they are who they were.
      const again = await h.add({ tenants: [kim, alex] });
      expect((await h.read(again)).tenants[0].tenant.userId).toBe(logins[1].id);
    }));

  it('cannot be removed while somebody works on what became of the deposit', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlord(client);
      const { organizationId } = h;
      const id = await h.add();
      const jordan = {
        organizationId,
        side: 'LANDLORD',
        id: 'user',
        name: 'Jordan Mills',
      } as const;
      const blind = { what: 'Broken blind', cents: 45_00, roomId: null };
      await saveDeduction(jordan, id, null, blind, { client, now });
      expect(await isRemovable(organizationId, id, client)).toBe(false);
      await expect(removeBroughtIn(organizationId, id, { client })).rejects.toThrow();
      expect((await h.read(id)).id).toBe(id);
    }));

  it('cannot be removed where the app wrote the lease, or once it is renewed', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlord(client);
      const { organizationId } = h;
      const own = await h.lease();
      expect(await isRemovable(organizationId, own.id, client)).toBe(false);
      const id = await h.add();
      await client.lease.create({
        data: {
          organizationId,
          unitId: h.unitId,
          startDate: d('2027-09-01'),
          endDate: d('2028-08-31'),
          monthlyRent: '1900.00',
          deposit: '1500.00',
          termsSnapshot: { renewsLeaseId: id },
        },
      });
      expect(await isRemovable(organizationId, id, client)).toBe(false);
    }));
});
