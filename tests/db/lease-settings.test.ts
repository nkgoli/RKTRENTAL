import type { PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { inShort, tenantAutopays } from '@/lib/autopay/office';
import { setAutopay, stopAutopay, stopAutopayOf } from '@/lib/autopay/settings';
import { connect } from '@/lib/db/connect';
import { settle } from '@/lib/lease-create/draft-model';
import { activateDraftLease } from '@/lib/lease-create/drafts';
import { createLeaseFromWizard, createRenewalFromWizard } from '@/lib/lease-create/service';
import { renewalDraft } from '@/lib/lease-create/start';
import { bringInLease } from '@/lib/leases/bring-in';
import { loadLeaseSettings } from '@/lib/leases/load-settings';
import { leasesDb } from '@/lib/leases/queries';
import { activateLease, createLease } from '@/lib/leases/service';
import { setLateFeesFor, setOnlineFor } from '@/lib/leases/settings';
import { applyLateFee, applyPaymentWebhook } from '@/lib/ledger';
import { addLateFees, leaseFees, setLateFees } from '@/lib/ledger/automatic-fees';
import { lateFeeKey } from '@/lib/ledger/core';
import { recordReceived } from '@/lib/ledger/received';
import type { OpenChannel } from '@/lib/mail/channel';
import { sendNotices } from '@/lib/notifications/run';
import { setNotice } from '@/lib/notifications/settings';
import { MockPaymentsProvider } from '@/lib/providers/mock';
import { loadTenantPayView, payRent } from '@/lib/tenant-pay';
import { organizationTenants } from '@/lib/tenants/queries';
import { agreed, at, autopayLandlord, due, RENT } from './autopay-landlord';
import { createDraft, createHome, type Home } from './home';
import { d } from './landlord';
import { notesOn } from './notes';
import { rolledBack } from './rolled-back';

const BY = 'Jordan Mills';
const channel: OpenChannel = {
  mode: 'sandbox',
  origin: 'https://rentals.example',
  transport: { name: 'mock', send: vi.fn() },
};
/** January's rent was due on the first, with five days of grace: its last day was the sixth. */
const late = at('01-07T12:30');

const settingsOf = async (client: PrismaClient, leaseId: string) => {
  const { lateFeesOff, lateFeesFrom, onlineOff } = await client.lease.findUniqueOrThrow({
    where: { id: leaseId },
  });
  return [lateFeesOff, lateFeesFrom, onlineOff];
};
const NOTHING = [false, null, false];

/** One who has late fees added since December. */
async function landlord(client: PrismaClient) {
  const h = await autopayLandlord(client);
  const { organizationId, provider } = h;
  const editor = { organizationId, name: BY };
  await setLateFees(organizationId, true, { client, now: agreed });
  /** Two leases, with January's rent on the ledger of each. */
  const two = async () => {
    const leases = [await h.lease(), await h.lease()];
    await h.post(due);
    return leases;
  };
  const lateFees = (leaseId: string, on: boolean, now = agreed) =>
    setLateFeesFor(editor, leaseId, on, { client, now });
  const online = (leaseId: string, on: boolean, now = agreed) =>
    setOnlineFor(editor, leaseId, on, { client, now });
  const addFees = (now = late) => addLateFees(organizationId, { client, now });
  /** What the late fee of a month is, if there is one. */
  const fee = async (leaseId: string, month = '2027-01') => {
    const row = await client.charge.findFirst({
      where: { leaseId, description: lateFeeKey(leaseId, month) },
    });
    return row && Number(row.amount) * 100;
  };
  const notes = async (leaseId: string) =>
    (await notesOn(client, { leaseId })).map(({ actorName, message }) => [actorName, message]);
  const view = async (tenantId: string, now = due) =>
    (await loadTenantPayView(organizationId, tenantId, now, client))!;
  const pay = async ({ id, tenantId }: { id: string; tenantId: string }, type = 'card') =>
    payRent(
      {
        ...{ organizationId, tenantId, leaseId: id, amountCents: RENT },
        asked: (await view(tenantId)).asked,
        paymentMethodId: await h.method(tenantId, type),
      },
      { client, provider, now: due },
    );
  /** What managers see of somebody's autopay. */
  const office = async (tenantId: string, now = agreed) =>
    (await tenantAutopays(organizationId, now, { client, provider })).find(
      (one) => one.tenantId === tenantId,
    )!;
  return {
    ...h,
    ...{ editor, two, lateFees, online, addFees, fee, notes, view, pay, office },
    set: (leaseId: string) => settingsOf(client, leaseId),
  };
}

describe.skipIf(process.env.RUN_DB_INTEGRATION !== '1')('what is otherwise for one lease', () => {
  const prisma = connect();
  beforeEach(() => vi.stubEnv('ROCKETRENTAL_SANDBOX', 'true'));
  afterEach(() => vi.unstubAllEnvs());
  afterAll(() => prisma.$disconnect());

  describe('automatic late fees', () => {
    it('are left out of it, and added on all others', () =>
      rolledBack(prisma, async (client) => {
        const h = await landlord(client);
        const [one, other] = await h.two();
        await h.lateFees(one.id, false);
        // Its tenants still agreed to a fee. Nobody says that the app adds it.
        const ahead = { cents: 7_500, after: d('2027-01-06') };
        expect((await h.view(one.tenantId)).lateFee).toMatchObject({ ...ahead, automatic: false });
        expect((await h.view(other.tenantId)).lateFee).toMatchObject({ ...ahead, automatic: true });
        const listed = await leaseFees(h.organizationId, client);
        expect(new Map(listed.map(({ leaseId, off }) => [leaseId, off]))).toEqual(
          new Map([
            [one.id, true],
            [other.id, false],
          ]),
        );
        expect(await h.addFees()).toBe(1);
        expect([await h.fee(one.id), await h.fee(other.id)]).toEqual([null, 7_500]);
        expect(await h.notes(one.id)).toEqual([[BY, 'Automatic late fees turned off']]);
        // A manager can charge it by hand.
        const january = { organizationId: h.organizationId, leaseId: one.id, month: '2027-01' };
        expect(await applyLateFee({ ...january, asOf: late }, client)).toMatchObject({
          eligible: true,
        });
        expect(await h.fee(one.id)).toBe(7_500);
      }));

    it('are not announced for it', () =>
      rolledBack(prisma, async (client) => {
        const h = await landlord(client);
        const { organizationId } = h;
        const [one, other] = await h.two();
        const email = (id: string) => `${id}@example.test`;
        await client.user.create({
          data: { organizationId, name: BY, role: 'MANAGER', email: email(organizationId) },
        });
        for (const { tenantId } of [one, other])
          await client.tenant.update({ where: { id: tenantId }, data: { email: email(tenantId) } });
        await h.lateFees(one.id, false);
        await setNotice({ organizationId, subjectId: 'jordan' }, 'RENT_DUE', true, {
          client,
          now: agreed,
        });
        await sendNotices(organizationId, channel, { client, now: at('12-29T16:00') });
        const sent = await client.emailDelivery.findMany({ where: { organizationId } });
        const bodyFor = ({ tenantId }: { tenantId: string }) =>
          sent.find(({ recipient }) => recipient === email(tenantId))!.body;
        expect(sent).toHaveLength(2);
        expect(bodyFor(other)).toContain('Late fee: $75 after January 6, 2027');
        expect(bodyFor(one)).not.toContain('Late fee');
      }));

    it('are for rent that turns late once they are on again', () =>
      rolledBack(prisma, async (client) => {
        const h = await landlord(client);
        const [inTime, tooLate] = await h.two();
        for (const { id } of [inTime, tooLate]) await h.lateFees(id, false);
        // January's rent could still be paid in time then,
        await h.lateFees(inTime.id, true, at('01-05T09:00'));
        expect(await h.addFees()).toBe(1);
        // and was late already here.
        await h.lateFees(tooLate.id, true, at('01-08T09:00'));
        expect(await h.addFees(at('01-08T10:00'))).toBe(0);
        expect([await h.fee(inTime.id), await h.fee(tooLate.id)]).toEqual([7_500, null]);
        await h.post(at('02-01T10:00'));
        expect(await h.addFees(at('02-07T12:30'))).toBe(2);
        expect(await h.notes(tooLate.id)).toEqual([
          [BY, 'Automatic late fees turned off'],
          [BY, 'Automatic late fees turned on'],
          [null, 'February late fee added automatically: $75.00 · Rent was due by Feb 6, 2027'],
        ]);
      }));

    it('come no earlier than for everybody', () =>
      rolledBack(prisma, async (client) => {
        const h = await landlord(client);
        const [{ id }] = await h.two();
        await h.lateFees(id, false);
        await h.lateFees(id, true, at('01-05T09:00'));
        const everybody = (on: boolean, now: Date) =>
          setLateFees(h.organizationId, on, { client, now });
        await everybody(false, at('01-05T10:00'));
        expect(await h.addFees()).toBe(0);
        await everybody(true, at('01-08T09:00'));
        expect(await h.addFees(at('01-08T10:00'))).toBe(0);
        expect(await h.fee(id)).toBeNull();
      }));

    it('leave what was added by then, and still put it right', () =>
      rolledBack(prisma, async (client) => {
        const h = await landlord(client);
        const [unpaid, paid] = await h.two();
        expect(await h.addFees()).toBe(2);
        for (const { id } of [unpaid, paid]) await h.lateFees(id, false, at('01-07T15:00'));
        // A check that had come in time is entered later.
        await recordReceived(
          h.organizationId,
          { leaseId: paid.id, key: randomUUID() },
          {
            ...{ amountCents: RENT, paidAt: d('2027-01-04'), note: null },
            ...{ paidWith: 'CHECK', checkNumber: null },
          },
          { client, now: at('01-08T10:00') },
        );
        expect([await h.fee(unpaid.id), await h.fee(paid.id)]).toEqual([7_500, null]);
      }));
  });

  describe('online payments', () => {
    it('can’t be made for it, and can for all others', () =>
      rolledBack(prisma, async (client) => {
        const h = await landlord(client);
        const [one, other] = await h.two();
        await h.online(one.id, false);
        expect((await h.view(one.tenantId)).online).toBeNull();
        expect((await h.view(other.tenantId)).online).toMatchObject({ takes: ['ach', 'card'] });
        await expect(h.pay(one)).rejects.toMatchObject({
          message: 'Online payments are off',
          problem: 'unavailable',
        });
        expect(h.charge).not.toHaveBeenCalled();
        expect((await h.pay(other)).status).toBe('SUCCEEDED');
        // Nobody waits for them to set it up.
        const rows = await organizationTenants(h.organizationId, client, due).setupRows();
        expect(new Map(rows.map(({ leaseId, checklist }) => [leaseId, !checklist]))).toEqual(
          new Map([
            [one.id, true],
            [other.id, false],
          ]),
        );
        await h.online(one.id, true);
        expect((await h.pay(one)).status).toBe('SUCCEEDED');
        expect(await h.notes(one.id)).toEqual([
          [BY, 'Online payments turned off'],
          [BY, 'Online payments turned on'],
        ]);
      }));

    it('still arrive if they were on their way', () =>
      rolledBack(prisma, async (client) => {
        const h = await landlord(client);
        const [lease] = await h.two();
        expect((await h.pay(lease, 'ach')).status).toBe('PENDING');
        await h.online(lease.id, false, due);
        const { providerReference } = await client.payment.findFirstOrThrow({
          where: { leaseId: lease.id, status: 'PENDING' },
        });
        await applyPaymentWebhook(
          {
            provider: 'mock',
            organizationId: h.organizationId,
            eventType: 'payment.succeeded',
          },
          JSON.stringify({ data: { providerReference } }),
          client,
        );
        expect(await h.open(lease.id)).toBe(0);
      }));

    it('pause autopay, and nobody pays a late fee for that', () =>
      rolledBack(prisma, async (client) => {
        const h = await landlord(client);
        const [one, other] = await h.two();
        for (const lease of [one, other]) await h.autopay(lease);
        await h.online(one.id, false);
        const { tenantId, unitId } = one;
        expect(inShort(await h.office(other.tenantId))).toMatchObject({ trouble: null });
        const paused = { next: [], failed: [], paused: true };
        expect(await h.office(tenantId)).toMatchObject(paused);
        const { autopay, amountDue } = await h.view(tenantId);
        expect(autopay.homes[0]).toMatchObject({
          ...{ onlineOff: true, planned: [], first: [] },
          on: { paused: true, next: null },
        });
        // So it is asked for, unlike the rent that autopay is going to pay.
        expect(amountDue.totalDueCents).toBe(RENT);
        expect((await h.view(other.tenantId)).amountDue.totalDueCents).toBe(0);
        // Nor can they change it for now.
        await expect(
          setAutopay(
            { organizationId: h.organizationId, tenantId, name: 'Alex Rivera' },
            {
              ...{ unitId, daysBefore: 3, shareCents: null, rentCents: RENT },
              paymentMethodId: await h.method(tenantId),
            },
            { client, provider: h.provider, now: agreed },
          ),
        ).rejects.toMatchObject({ problem: 'unavailable' });

        expect(await h.round()).toBe(1);
        expect(h.charge).toHaveBeenCalledTimes(1);
        expect(await h.runs(one.id)).toEqual([['2027-01-01', 'MISSED']]);
        expect([await h.paid(one.id), await h.paid(other.id)]).toEqual([[], [[RENT, 'SUCCEEDED']]]);
        expect(await h.addFees()).toBe(0);
        // That it took nothing is what the landlord wanted.
        expect(await h.office(tenantId, late)).toMatchObject(paused);

        // On again, it goes on with the next rent.
        await h.online(one.id, true, late);
        expect(await h.office(tenantId, late)).toMatchObject({
          failed: [{ leaseId: one.id, dueDate: d('2027-01-01') }],
          paused: false,
        });
        await h.pay({ ...one }, 'card');
        await h.round(at('02-01T15:00'));
        expect(await h.runs(one.id)).toEqual([
          ['2027-01-01', 'MISSED'],
          ['2027-02-01', 'DONE'],
        ]);
      }));
  });

  describe('autopay', () => {
    it('can be turned off by a manager, and only turned on by the tenant', () =>
      rolledBack(prisma, async (client) => {
        const [h, elsewhere] = [await landlord(client), await landlord(client)];
        const { organizationId } = h;
        const lease = await h.lease();
        const { tenantId, unitId } = lease;
        const id = await h.autopay(lease);
        const off = (editor = h.editor) =>
          stopAutopayOf(editor, { tenantId, unitId }, { client, now: agreed });
        const row = () => client.autopay.findUniqueOrThrow({ where: { id } });
        expect(await off(elsewhere.editor)).toBeNull();
        expect((await row()).stoppedAt).toBeNull();
        expect(await off()).toEqual({ autopayId: id });
        expect(await off()).toBeNull();
        expect(await row()).toMatchObject({ stoppedAt: agreed, stoppedByOffice: true });
        expect(await h.round()).toBe(0);
        expect(await h.notes(lease.id)).toEqual([[BY, 'Autopay of Alex Rivera turned off']]);

        const tenant = { organizationId, tenantId, name: 'Alex Rivera' };
        await setAutopay(
          tenant,
          {
            ...{ unitId, daysBefore: 0, shareCents: null, rentCents: RENT },
            paymentMethodId: await h.method(tenantId),
          },
          { client, provider: h.provider, now: due },
        );
        expect(await row()).toMatchObject({ stoppedAt: null, stoppedByOffice: false });
        await stopAutopay(tenant, unitId, { client, now: late });
        expect(await row()).toMatchObject({ stoppedAt: late, stoppedByOffice: false });
        expect((await h.said(lease.id)).at(-1)).toBe('Autopay turned off by Alex Rivera');
      }));
  });

  describe('goes on', () => {
    it('with each lease that renews it, however that begins', () =>
      rolledBack(prisma, async (client) => {
        const year = (first: number) => ({
          ...{ startDate: d(`${first}-01-01`), endDate: d(`${first}-12-31`) },
          ...{ monthlyRent: '1500.00', deposit: '0', lateFee: '75.00', graceDays: 5 },
        });
        const draft = (h: Home) => createDraft(client, h);
        const ways: Record<string, (h: Home, before: string) => Promise<string>> = {
          'without a wording': async ({ organizationId, unit, tenant }) =>
            (await createLease(organizationId, unit.id, tenant.id, year(2070), 'ACTIVE', client))
              .id,
          'as a draft': async (h) => {
            const { leaseId } = await draft(h);
            await activateLease(h.organizationId, leaseId, client);
            return leaseId;
          },
          'as a draft in the editor': async (h) => {
            const { leaseId, draft: written } = await draft(h);
            const started = await activateDraftLease(h.organizationId, leaseId, written, client);
            expect(started).toMatchObject({ ok: true });
            return leaseId;
          },
          'as a new lease': async (h) =>
            (
              await createLeaseFromWizard(
                h.organizationId,
                (await draft(h)).draft,
                'ACTIVE',
                client,
              )
            ).id,
          'as a renewal': async ({ organizationId }, before) =>
            (
              await createRenewalFromWizard(
                organizationId,
                before,
                settle((await renewalDraft(organizationId, before, client))!),
                'ACTIVE',
                client,
              )
            ).id,
          'on paper': async ({ organizationId, unit, tenant }) =>
            (
              await bringInLease(
                organizationId,
                unit.id,
                {
                  ...{ known: [tenant.id], tenants: [], ...year(2070), term: 'FIXED' },
                  ...{ rentDueDay: 1, chargedFrom: null, depositPaid: false },
                },
                BY,
                { client, now: agreed },
              )
            ).leaseId,
        };
        for (const [way, begin] of Object.entries(ways)) {
          const h = await createHome(client);
          const { organizationId } = h;
          const { leaseId } = await createDraft(client, h, { startDate: '2069-01-01' });
          await activateLease(organizationId, leaseId, client);
          const editor = { organizationId, name: BY };
          const set = [
            [setLateFeesFor, false],
            [setLateFeesFor, true],
            [setLateFeesFor, false],
            [setOnlineFor, false],
          ] as const;
          for (const [change, on] of set) await change(editor, leaseId, on, { client, now: due });
          const next = await begin(h, leaseId);
          expect(next, way).not.toBe(leaseId);
          expect(await settingsOf(client, next), way).toEqual([true, due, true]);
          expect(await settingsOf(client, leaseId), way).toEqual([true, due, true]);
        }
      }));

    it('as it was on the last of them', () =>
      rolledBack(prisma, async (client) => {
        const h = await landlord(client);
        const first = await h.lease({
          ...{ startDate: d('2025-12-01'), endDate: d('2026-11-30') },
          ...{ term: 'FIXED', status: 'ENDED' },
        });
        const same = { unitId: first.unitId, tenantId: first.tenantId, term: 'FIXED' } as const;
        const second = await h.lease({ ...same, endDate: d('2027-01-31') });
        await h.online(second.id, false);
        await h.lateFees(second.id, false);
        const third = await createLease(
          h.organizationId,
          same.unitId,
          same.tenantId,
          {
            ...{ startDate: d('2027-02-01'), endDate: d('2028-01-31'), monthlyRent: '1900.00' },
            ...{ deposit: '0', lateFee: '75.00', graceDays: 5 },
          },
          'ACTIVE',
          client,
        );
        expect(await h.set(first.id)).toEqual(NOTHING);
        expect(await h.set(third.id)).toEqual(await h.set(second.id));
        expect((await h.set(third.id))[2]).toBe(true);
      }));

    it('and not for whoever lives there after them', () =>
      rolledBack(prisma, async (client) => {
        const h = await landlord(client);
        const { id, unitId } = await h.lease({ endDate: d('2027-01-31'), term: 'FIXED' });
        await h.lateFees(id, false);
        await h.online(id, false);
        const next = await createLease(
          h.organizationId,
          unitId,
          await h.tenant('Sam Reed'),
          {
            ...{ startDate: d('2027-02-01'), endDate: d('2028-01-31'), monthlyRent: '1900.00' },
            ...{ deposit: '0', lateFee: '75.00', graceDays: 5 },
          },
          'ACTIVE',
          client,
        );
        expect(await h.set(next.id)).toEqual(NOTHING);
        // Nor does what is set for them reach the ones before.
        await h.online(id, true);
        await h.online(next.id, false);
        expect((await h.set(id))[2]).toBe(false);
      }));

    it('with the leases after it that there are already, and each says so', () =>
      rolledBack(prisma, async (client) => {
        const h = await landlord(client);
        const before = await h.lease({
          ...{ startDate: d('2025-12-01'), endDate: d('2026-11-30') },
          ...{ term: 'FIXED', status: 'ENDED' },
        });
        const same = { unitId: before.unitId, tenantId: before.tenantId, term: 'FIXED' } as const;
        const now = await h.lease({ ...same, endDate: d('2027-01-31') });
        const next = await h.lease({
          ...{ ...same, startDate: d('2027-02-01'), endDate: d('2028-01-31') },
        });
        const isOff = async () => {
          const all = [];
          for (const { id } of [before, now, next]) all.push((await h.set(id))[2]);
          return all;
        };
        const [off, on] = ['off', 'on'].map((to) => [BY, `Online payments turned ${to}`]);
        await h.online(now.id, false);
        expect(await isOff()).toEqual([false, true, true]);
        // Once more, there is nothing new to say.
        await h.online(now.id, false);
        expect([await h.notes(now.id), await h.notes(next.id)]).toEqual([[off], [off]]);
        await h.online(next.id, true);
        expect(await isOff()).toEqual([false, true, false]);
        await h.online(now.id, true);
        expect(await isOff()).toEqual([false, false, false]);
        expect([await h.notes(now.id), await h.notes(next.id)]).toEqual([
          [off, on],
          [off, on],
        ]);
        expect(await h.notes(before.id)).toEqual([]);
      }));

    it('and not with one that was called off', () =>
      rolledBack(prisma, async (client) => {
        const h = await landlord(client);
        const { id, unitId, tenantId } = await h.lease({ term: 'FIXED' });
        const off = await h.lease({
          ...{ unitId, tenantId, startDate: d('2027-12-01'), endDate: d('2028-11-30') },
          ...{ status: 'TERMINATED', moveOutDate: d('2027-12-01') },
        });
        await h.online(id, false);
        expect([await h.set(id), await h.set(off.id)]).toEqual([[false, null, true], NOTHING]);
        // What is set there is its own.
        await h.lateFees(off.id, false);
        expect([await h.set(id), await h.set(off.id)]).toEqual([
          [false, null, true],
          [true, null, false],
        ]);
      }));
  });

  it('is nobody else’s to change, and not there on a draft', () =>
    rolledBack(prisma, async (client) => {
      const [h, elsewhere] = [await landlord(client), await landlord(client)];
      const [lease, draft] = [await h.lease(), await h.lease({ status: 'DRAFT' })];
      for (const change of [setLateFeesFor, setOnlineFor])
        for (const [editor, id] of [
          [elsewhere.editor, lease.id],
          [h.editor, draft.id],
          [h.editor, 'nothing'],
        ] as const)
          await expect(change(editor, id, false, { client })).rejects.toMatchObject({
            message: 'Lease not found.',
          });
      expect([await h.set(lease.id), await h.set(draft.id)]).toEqual([NOTHING, NOTHING]);
      expect(await h.notes(lease.id)).toEqual([]);
    }));

  describe('is shown', () => {
    it('for a lease that runs, with what can be set there', () =>
      rolledBack(prisma, async (client) => {
        const h = await landlord(client);
        const lease = await h.lease();
        const { id: leaseId, unitId, tenantId } = lease;
        const load = async (
          id = leaseId,
          provider: MockPaymentsProvider | undefined = h.provider,
        ) =>
          loadLeaseSettings(
            (await leasesDb(h.organizationId, client, agreed).detail(id))!,
            agreed,
            {
              client,
              provider,
            },
          );
        const all = {
          ...{ leaseId, unitId, tenants: [{ id: tenantId, name: 'Alex Rivera' }] },
          lateFees: { on: true, graceDays: 5, cents: 7_500 },
          online: { on: true, takes: ['ach', 'card'] },
          ...{ autopays: [], onItsWay: false },
        };
        expect(await load()).toEqual(all);
        expect(await load(leaseId, new MockPaymentsProvider(['card']))).toMatchObject({
          online: { takes: ['card'] },
        });

        await h.autopay(lease);
        const next = { on: '2027-01-01', cents: RENT };
        const autopay = { person: tenantId, next, trouble: null };
        expect(await load()).toEqual({ ...all, autopays: [autopay] });
        await h.post(due);
        await h.pay(lease, 'ach');
        await h.lateFees(leaseId, false);
        await h.online(leaseId, false);
        expect(await load()).toEqual({
          ...all,
          lateFees: { ...all.lateFees, on: false },
          online: { ...all.online, on: false },
          autopays: [{ ...autopay, next: null, trouble: 'paused' }],
          onItsWay: true,
        });
        // Another lease has none of that.
        const other = await h.lease({ lateFee: '0' });
        expect(await load(other.id)).toMatchObject({
          ...{ lateFees: null, autopays: [], onItsWay: false },
          online: { on: true },
        });
        for (const status of ['DRAFT', 'ENDED', 'TERMINATED'] as const) {
          await client.lease.update({ where: { id: leaseId }, data: { status } });
          expect(await load(), status).toBeNull();
        }
      }));

    it('only where the landlord has it at all', () =>
      rolledBack(prisma, async (client) => {
        const h = await landlord(client);
        const lease = await h.lease();
        const load = async () =>
          loadLeaseSettings(
            (await leasesDb(h.organizationId, client, agreed).detail(lease.id))!,
            agreed,
            { client },
          );
        await setLateFees(h.organizationId, false, { client, now: agreed });
        expect(await load()).toMatchObject({ lateFees: null, online: { on: true } });
        // Nobody takes payments for them any more.
        vi.stubEnv('ROCKETRENTAL_SANDBOX', 'false');
        vi.stubEnv('STRIPE_SECRET_KEY', '');
        expect(await load()).toBeNull();
        await setLateFees(h.organizationId, true, { client, now: agreed });
        expect(await load()).toMatchObject({ lateFees: { on: true }, online: null });
        // Autopay that somebody still has can be turned off all the same.
        await setLateFees(h.organizationId, false, { client, now: agreed });
        await h.autopay(lease);
        expect(await load()).toMatchObject({
          ...{ lateFees: null, online: null },
          autopays: [{ person: lease.tenantId, trouble: 'paused' }],
        });
      }));
  });
});
