import type { Prisma, PrismaClient } from '@prisma/client';
import { afterAll, describe, expect, it } from 'vitest';
import { rentedHomes } from '@/lib/autopay/store';
import { connect } from '@/lib/db/connect';
import { agreementDocument } from '@/lib/esign/agreement-document';
import { sendLeaseForSignature } from '@/lib/esign/service';
import { settle } from '@/lib/lease-create/draft-model';
import { activateDraftLease, saveLeaseDraft } from '@/lib/lease-create/drafts';
import { storedDraft } from '@/lib/lease-create/lease-terms';
import { createRenewalFromWizard } from '@/lib/lease-create/service';
import { renewalDraft } from '@/lib/lease-create/start';
import type { WizardDraft } from '@/lib/lease-create/types';
import { bringInLease } from '@/lib/leases/bring-in';
import { reopenEnded } from '@/lib/leases/ended';
import {
  addExtra,
  changeExtra,
  extraChoices,
  removeExtra,
  type ExtraChosen,
} from '@/lib/leases/extras';
import { activateLease, createLease, terminateLease } from '@/lib/leases/service';
import { OwedChanges } from '@/lib/leases/terms';
import { applyLateFee, ensureRentCharges } from '@/lib/ledger';
import { readExtras, type RentExtra } from '@/lib/ledger/core';
import { extraStamp } from '@/lib/ledger/extras';
import type { ExtraInput } from '@/lib/ledger/payment-input';
import { newId } from '@/lib/new-id';
import { loadTenantPayView } from '@/lib/tenant-pay/service';
import { loadTenantHome, loadTenantLease } from '@/lib/tenant-portal';
import { autopayLandlord, due } from './autopay-landlord';
import { changeTo } from './charges';
import { copies } from './copies';
import { createDraft, createHome } from './home';
import { createLandlord, d } from './landlord';
import { rolledBack } from './rolled-back';
import { signing } from './signing';
import { inside, whileOpen } from './while-open';

const at = (day: string) => new Date(`${day}T15:00:00.000Z`);
const now = at('2027-03-10');
const BY = 'Jordan Mills';
const RENT = 1500;

/** Parking and the like, charged with the rent of a lease that runs, and money off the rent. */
describe.skipIf(process.env.RUN_DB_INTEGRATION !== '1')('monthly charges (PostgreSQL)', () => {
  const prisma = connect();
  afterAll(() => prisma.$disconnect());

  /** What a manager does with the extras of leases, and what is on record of them. */
  function byHand(client: PrismaClient, organizationId: string) {
    type More = { confirmed?: boolean; now?: Date };
    const options = { actorName: BY, client, now };
    const read = (id: string) => client.lease.findUniqueOrThrow({ where: { id } });
    const extras = async (id: string) => readExtras((await read(id)).rentExtras);
    /** The last one of that name, as somebody sees it. */
    const one = async (id: string, name: string): Promise<RentExtra> =>
      (await extras(id)).findLast((extra) => extra.name === name)!;
    const saw = async (
      id: string,
      name: string,
      since: string | null = null,
    ): Promise<ExtraChosen> => {
      const extra = await one(id, name);
      return { id: extra.id, was: extraStamp(extra), since };
    };
    return {
      read,
      saw,
      one,
      /** What for, how much, and the first and the last month. */
      list: async (id: string) =>
        (await extras(id)).map(({ name, cents, from, until }) => [name, cents, from, until]),
      add: (
        id: string,
        name: string,
        cents: number,
        [from, until]: [from?: string | null, until?: string | null] = [],
        more: More = {},
      ) =>
        addExtra(
          organizationId,
          id,
          { id: newId(), name, cents, from: from ?? null, until: until ?? null },
          { ...options, ...more },
        ),
      change: async (
        id: string,
        name: string,
        input: Partial<ExtraInput>,
        since: string | null = null,
        more: More = {},
      ) => {
        const { cents, from, until } = await one(id, name);
        return changeExtra(
          organizationId,
          id,
          await saw(id, name, since),
          { name, cents, from, until, ...input },
          { ...options, ...more },
        );
      },
      remove: async (id: string, name: string, since: string | null = null, more: More = {}) =>
        removeExtra(organizationId, id, await saw(id, name, since), { ...options, ...more }),
      /** What the activity of a lease says about it, for those who keep the books. */
      said: async (leaseId: string) =>
        (
          await client.leaseEvent.findMany({
            where: { leaseId, kind: 'NOTE' },
            orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          })
        ).map(({ area, actorName, message }) => {
          expect([area, actorName]).toEqual(['MONEY', BY]);
          return message;
        }),
    };
  }

  async function landlord(client: PrismaClient) {
    const h = await createLandlord(client, now);
    /** One year at $1,500, due on the 1st, charged from December to March. */
    const lease = async (
      data: Partial<Prisma.LeaseUncheckedCreateInput> & { tenantId?: string } = {},
    ) => {
      const row = await h.lease({
        ...{ startDate: d('2026-12-01'), endDate: d('2027-11-30'), term: 'FIXED' },
        ...{ monthlyRent: `${RENT}.00`, ...data },
      });
      for (const day of ['2026-12-28', '2027-01-28', '2027-02-28', '2027-03-01'])
        await h.post(at(day));
      return row;
    };
    const charges = (leaseId: string) =>
      client.charge.findMany({
        where: { leaseId, kind: 'RENT' },
        orderBy: [{ dueDate: 'asc' }, { id: 'asc' }],
      });
    /** The rent of each month that was charged, from December on. */
    const rent = async (leaseId: string) =>
      (await charges(leaseId)).map(({ amount }) => Number(amount));
    return { ...h, ...byHand(client, h.organizationId), lease, charges, rent };
  }

  it('are part of the rent, from a month on or all along', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlord(client);
      const { id } = await h.lease();
      const ids = (await h.charges(id)).map((charge) => charge.id);
      await h.add(id, 'Parking', 5_000, ['2027-02']);
      expect(await h.rent(id)).toEqual([1500, 1500, 1550, 1550]);
      expect((await h.read(id)).rentExtras).toEqual([
        { id: expect.any(String), name: 'Parking', amount: '50.00', from: '2027-02', until: null },
      ]);
      await h.add(id, 'Storage', 2_550);
      expect(await h.rent(id)).toEqual([1525.5, 1525.5, 1575.5, 1575.5]);
      expect((await h.charges(id)).map((charge) => charge.id)).toEqual(ids);
      await h.post(at('2027-04-01'));
      expect((await h.rent(id)).at(-1)).toBe(1575.5);
      // What the lease calls its rent is without them.
      expect(Number((await h.read(id)).monthlyRent)).toBe(RENT);
      expect(await h.said(id)).toEqual([
        'Parking added: $50 a month from Feb 1, 2027',
        'Storage added: $25.50 a month',
      ]);
    }));

  it('are added once, however often that is asked for', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlord(client);
      const { id } = await h.lease();
      const parking = { id: newId(), name: 'Parking', cents: 5_000, from: '2027-03', until: null };
      // From its first month on is all along.
      const storage = { ...parking, id: newId(), name: 'Storage', from: '2026-12' };
      const add = (extra: RentExtra) =>
        addExtra(h.organizationId, id, extra, { actorName: BY, client, now });
      for (const extra of [parking, parking, storage, storage]) await add(extra);
      const once = [
        ['Parking', 5_000, '2027-03', null],
        ['Storage', 5_000, null, null],
      ];
      expect(await h.list(id)).toEqual(once);
      expect(await h.rent(id)).toEqual([1550, 1550, 1550, 1600]);
      expect(await h.said(id)).toHaveLength(2);
      // Somebody has changed it since the first press.
      await expect(add({ ...parking, cents: 6_000 })).rejects.toMatchObject({
        message: 'This has changed since. Reload the page.',
      });
      expect(await h.list(id)).toEqual(once);
    }));

  it('begin and end with a month that their lease has', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlord(client);
      const theirs = await landlord(client);
      const { id } = await h.lease();
      const choices = (organizationId = h.organizationId) =>
        extraChoices(organizationId, id, { client, now });
      const { months, ...rest } = (await choices())!;
      // March was charged, so April is the next one.
      expect(rest).toEqual({ first: '2026-12', usual: '2027-04', whole: null, sent: false });
      expect(months).toHaveLength(12);
      expect([months[0], months[11]]).toEqual([
        { month: '2026-12', from: '2026-12-01', until: '2026-12-31' },
        { month: '2027-11', from: '2027-11-01', until: '2027-11-30' },
      ]);
      expect(await choices(theirs.organizationId)).toBeNull();
      await terminateLease(h.organizationId, id, client, now, d('2027-03-09'), BY);
      expect(await choices()).toBeNull();
    }));

  it('are what their tenant sees and pays', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlord(client);
      const { organizationId } = h;
      const { id, unitId, tenantId } = await h.lease({ endDate: d('2027-05-31') });
      const alex = {
        role: 'TENANT',
        organizationId,
        subjectId: 'alex',
        name: 'Alex',
        tenantId,
      } as const;
      const home = async (day = now) => {
        const { rentCents, next } = (await loadTenantHome(alex, day, client))!;
        return [rentCents, next];
      };
      expect(await home()).toEqual([150_000, null]);
      await h.add(id, 'Parking', 5_000, ['2027-03']);
      await h.add(id, 'Special', -10_000, ['2027-04', '2027-04']);
      const april = { cents: 145_000, from: d('2027-04-01'), until: d('2027-04-30') };
      expect(await home()).toEqual([155_000, april]);

      const lease = await loadTenantLease(alex, {
        ...{ client, now },
        files: { list: async () => [] },
      });
      expect(lease).toMatchObject({ monthlyRentCents: 150_000, whenSigned: {} });
      expect(
        lease!.extras.map(({ name, state, starts, ends }) => [name, state, starts, ends]),
      ).toEqual([
        ['Parking', 'now', '2027-03-01', null],
        ['Special', 'coming', '2027-04-01', '2027-04-30'],
      ]);

      const { amountDue } = (await loadTenantPayView(organizationId, tenantId, now, client))!;
      expect(amountDue.lines.map(({ label, parts }) => [label, parts])).toEqual([
        ['December rent', undefined],
        ['January rent', undefined],
        ['February rent', undefined],
        [
          'March rent',
          [
            { name: null, cents: 150_000 },
            { name: 'Parking', cents: 5_000 },
          ],
        ],
      ]);

      // The lease after this one costs what it says, with what goes on.
      await createLease(
        organizationId,
        unitId,
        tenantId,
        {
          ...{ startDate: d('2027-06-01'), endDate: d('2028-05-31'), monthlyRent: '1600.00' },
          ...{ deposit: '0', lateFee: '75.00', graceDays: 5 },
        },
        'ACTIVE',
        client,
      );
      const june = { cents: 165_000, from: d('2027-06-01'), until: null };
      expect(await home(at('2027-05-02'))).toEqual([155_000, june]);
    }));

  it('can take something off, up to all of it', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlord(client);
      const { id } = await h.lease({ eSignStatus: 'NOT_SENT' });
      await h.add(id, 'Discount', -20_000, ['2027-02', '2027-02']);
      expect(await h.rent(id)).toEqual([1500, 1500, 1300, 1500]);
      // A free month is on the ledger as well, once.
      await h.add(id, 'Free month', -150_000, ['2027-04', '2027-04']);
      for (const day of ['2027-04-01', '2027-04-02']) await h.post(at(day));
      expect(await h.rent(id)).toEqual([1500, 1500, 1300, 1500, 0]);
      expect(await h.said(id)).toEqual([
        'Discount added: $200 off a month from Feb 1, 2027 until Feb 28, 2027',
        'Free month added: $1,500 off a month from Apr 1, 2027 until Apr 30, 2027',
      ]);
      const most = (cents: number, month: string) =>
        expect(h.add(id, 'More', cents, [month, month])).rejects.toMatchObject;
      await most(-160_000, '2027-05')({ field: 'amount', message: 'At most $1,500.' });
      await h.add(id, 'Parking', 5_000);
      await most(-160_000, '2027-05')({ field: 'amount', message: 'At most $1,550.' });
      await most(-140_000, '2027-02')({ field: 'amount', message: 'At most $1,350.' });
      await most(-10_000, '2027-04')({ field: 'amount', message: 'At most $50.' });
      expect(await h.rent(id)).toEqual([1550, 1550, 1350, 1550, 50]);
      // The rent goes down: nothing about them is refused that doesn't take more off.
      await client.lease.update({ where: { id }, data: { monthlyRent: '1400.00' } });
      await h.change(id, 'Free month', { name: 'Gift' });
      await h.change(id, 'Parking', { cents: 1_000 });
      expect(await h.list(id)).toEqual([
        ['Discount', -20_000, '2027-02', '2027-02'],
        ['Gift', -150_000, '2027-04', '2027-04'],
        ['Parking', 1_000, null, null],
      ]);
    }));

  it('change from a month on, or all along', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlord(client);
      const { id } = await h.lease();
      await h.add(id, 'Parking', 5_000);
      await h.change(id, 'Parking', { cents: 6_000 }, '2027-03');
      expect(await h.rent(id)).toEqual([1550, 1550, 1550, 1560]);
      expect(await h.list(id)).toEqual([
        ['Parking', 5_000, null, '2027-02'],
        ['Parking', 6_000, '2027-03', null],
      ]);
      await h.change(id, 'Parking', { cents: 7_000 });
      expect(await h.rent(id)).toEqual([1550, 1550, 1550, 1570]);

      const before = await h.charges(id);
      // Another name isn't since a month.
      await h.change(id, 'Parking', { name: 'Garage' }, '2027-04');
      expect(await h.list(id)).toHaveLength(2);
      await h.change(id, 'Garage', { until: '2027-06' });
      await h.change(id, 'Garage', { until: null });
      expect(await h.charges(id)).toEqual(before);
      await h.change(id, 'Garage', { from: '2027-04' });
      expect(await h.rent(id)).toEqual([1550, 1550, 1550, 1500]);
      await h.change(id, 'Garage', { name: 'Parking', cents: 8_000, from: null, until: '2027-01' });
      expect(await h.rent(id)).toEqual([1630, 1630, 1550, 1500]);
      const said = [
        'Parking added: $50 a month',
        'Parking $50 → $60 from Mar 1, 2027',
        'Parking $60 → $70',
        'Parking is now Garage',
        'Garage ends Jun 30, 2027',
        'Garage has no end',
        'Garage starts Apr 1, 2027',
        'Garage is now Parking · Parking $70 → $80 · Parking starts Dec 1, 2026 · Parking ends Jan 31, 2027',
      ];
      expect(await h.said(id)).toEqual(said);
      // The same again says nothing, also on a lease that begins later by now.
      await h.change(id, 'Parking', {});
      expect(await h.said(id)).toEqual(said);
      const moved = await h.lease({
        rentExtras: [
          { id: newId(), name: 'Parking', amount: '50.00', from: '2026-11', until: null },
        ],
      });
      await h.change(moved.id, 'Parking', { from: null });
      expect(await h.said(moved.id)).toEqual([]);
    }));

  it('are not changed by somebody who saw something else, or for no month', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlord(client);
      const { id } = await h.lease();
      await h.add(id, 'Parking', 5_000);
      const seen = await h.saw(id, 'Parking');
      const input = { name: 'Parking', cents: 9_000, from: null, until: null };
      await h.change(id, 'Parking', { cents: 6_000 });
      for (const late of [
        () => changeExtra(h.organizationId, id, seen, input, { client, now }),
        () => removeExtra(h.organizationId, id, seen, { client, now }),
      ])
        await expect(late()).rejects.toMatchObject({
          message: 'This has changed since. Reload the page.',
        });

      const refused = (run: Promise<void>, field: string, message = 'Choose a month.') =>
        expect(run).rejects.toMatchObject({ field, message });
      const early = 'This is before it starts.';
      await refused(h.add(id, 'Storage', 1_000, ['2027-12']), 'from');
      await refused(h.add(id, 'Storage', 1_000, ['2027-05', '2027-04']), 'until', early);
      await refused(h.add(id, 'Storage', 1_000, [null, '2026-11']), 'until', early);
      await refused(h.change(id, 'Parking', { cents: 7_000 }, '2027-12'), 'since');
      await refused(
        h.change(id, 'Parking', { cents: 7_000, until: '2027-05' }, '2027-06'),
        'since',
      );
      await h.change(id, 'Parking', { until: '2027-05' });
      await refused(h.remove(id, 'Parking', '2027-06'), 'since');
      expect(await h.list(id)).toEqual([['Parking', 6_000, null, '2027-05']]);
    }));

  it('are removed from a month on, or as if they had never been there', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlord(client);
      const { id } = await h.lease();
      await h.add(id, 'Parking', 5_000);
      await h.add(id, 'Storage', 1_000);
      await h.remove(id, 'Parking', '2027-03');
      expect(await h.rent(id)).toEqual([1560, 1560, 1560, 1510]);
      expect(await h.list(id)).toEqual([
        ['Parking', 5_000, null, '2027-02'],
        ['Storage', 1_000, null, null],
      ]);
      for (const name of ['Parking', 'Storage']) await h.remove(id, name);
      expect(await h.rent(id)).toEqual([1500, 1500, 1500, 1500]);
      expect((await h.read(id)).rentExtras).toBeNull();
      expect((await h.said(id)).slice(2)).toEqual([
        'Parking removed from Mar 1, 2027',
        'Parking removed',
        'Storage removed',
      ]);
    }));

  it('ask first where that changes what is owed today', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlord(client);
      const { id } = await h.lease();
      const ask = { confirmed: false };
      const owes = async (run: Promise<void>) => {
        const error = await run.then(
          () => null,
          (thrown: unknown) => thrown,
        );
        expect(error).toBeInstanceOf(OwedChanges);
        const { before, after } = error as OwedChanges;
        return [before / 100, after / 100];
      };
      expect(await owes(h.add(id, 'Parking', 5_000, ['2027-02'], ask))).toEqual([6000, 6100]);
      expect(await h.rent(id)).toEqual([1500, 1500, 1500, 1500]);
      expect((await h.read(id)).rentExtras).toBeNull();
      expect(await h.said(id)).toEqual([]);
      // Also where rent was due since it was charged the last time, and where there was none: that
      // begins with this month.
      const april = { ...ask, now: at('2027-04-02') };
      expect(await owes(h.add(id, 'Parking', 5_000, ['2027-04'], april))).toEqual([7500, 7550]);
      const { id: free } = await h.lease({ monthlyRent: '0' });
      expect(await owes(h.add(free, 'Parking', 5_000, [], ask))).toEqual([0, 50]);
      // Nobody owes anything for April yet.
      await h.add(id, 'Parking', 5_000, ['2027-04'], ask);
      await h.change(id, 'Parking', { cents: 6_000 }, null, ask);
      expect(await owes(h.change(id, 'Parking', { from: null }, null, ask))).toEqual([6000, 6240]);
      await h.remove(id, 'Parking', null, ask);
      expect(await h.list(id)).toEqual([]);
      // Below zero it is their credit.
      for (const day of ['2026-12-01', '2027-01-01', '2027-02-01', '2027-03-01'])
        await h.pay(id, '1500.00', day);
      const discount = h.add(id, 'Discount', -10_000, ['2027-03', '2027-03'], ask);
      expect(await owes(discount)).toEqual([0, -100]);
    }));

  it('have to be signed again where a copy is out, and one that is signed stands', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlord(client);
      const send = copies(client, h.organizationId);
      const { id, tenantId } = await h.lease();
      const out = await send(id, [tenantId], false);
      await h.add(id, 'Parking', 5_000);
      expect(await out()).toEqual(['NOT_SENT', 'superseded']);
      const signed = await send(id, [tenantId]);
      await h.remove(id, 'Parking');
      expect(await signed()).toEqual(['SIGNED', 'stands']);
    }));

  it('leave the amount alone that somebody gave a month by hand', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlord(client);
      const { id } = await h.lease();
      const march = (await h.charges(id)).at(-1)!;
      const editor = { organizationId: h.organizationId, name: BY };
      await changeTo(client, editor, march.id, 120_000, { reason: 'Broken heating' });
      await h.add(id, 'Parking', 5_000);
      expect(await h.rent(id)).toEqual([1550, 1550, 1550, 1200]);
      const { originalAmount } = (await h.charges(id)).at(-1)!;
      expect(Number(originalAmount)).toBe(1550);
    }));

  it('come back with the rent of a lease that was ended by mistake', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlord(client);
      // From month to month, so its last days are charged by the day.
      const { id } = await h.lease({ endDate: d('2026-12-31'), term: 'FIXED_THEN_MONTHLY' });
      await h.add(id, 'Parking', 5_000);
      await terminateLease(h.organizationId, id, client, now, d('2027-02-14'), BY);
      expect(await h.rent(id)).toEqual([1550, 1550, 775]);
      await expect(h.add(id, 'Storage', 1_000)).rejects.toMatchObject({
        message: 'Only for a lease that is active.',
      });
      await reopenEnded(h.organizationId, id, BY, { client, now });
      expect(await h.rent(id)).toEqual([1550, 1550, 1550, 1550]);
      await h.add(id, 'Storage', 1_000);
      expect(await h.rent(id)).toEqual([1560, 1560, 1560, 1560]);
    }));

  it('don’t raise the late fee, which is for the rent', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlord(client);
      const fee = async (id: string) => {
        const asOf = at('2027-03-20');
        const input = { organizationId: h.organizationId, leaseId: id, month: '2027-03', asOf };
        const decision = await applyLateFee(input, client);
        return decision.eligible && decision.fee.amountCents;
      };
      // More than Texas allows for this rent.
      const [plain, parked] = [
        await h.lease({ lateFee: '900.00' }),
        await h.lease({ lateFee: '900.00' }),
      ];
      await h.add(parked.id, 'Parking', 90_000);
      const allowed = await fee(plain.id);
      expect(allowed).toBeGreaterThan(0);
      expect(allowed).toBeLessThan(90_000);
      expect(await fee(parked.id)).toBe(allowed);
    }));

  it('are nothing for drafts, for leases that are over, or for other landlords', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlord(client);
      const theirs = await landlord(client);
      const { id } = await h.lease();
      await expect(theirs.add(id, 'Parking', 5_000)).rejects.toMatchObject({
        message: 'Lease not found.',
      });
      await h.add(id, 'Parking', 5_000);
      const extra = await h.saw(id, 'Parking');
      const input = { name: 'Parking', cents: 1, from: null, until: null };
      for (const run of [
        () => changeExtra(theirs.organizationId, id, extra, input, { client, now }),
        () => removeExtra(theirs.organizationId, id, extra, { client, now }),
      ])
        await expect(run()).rejects.toMatchObject({ message: 'Lease not found.' });
      expect(await h.rent(id)).toEqual([1550, 1550, 1550, 1550]);

      const home = await createHome(client);
      const { leaseId } = await createDraft(client, home);
      await expect(
        byHand(client, home.organizationId).add(leaseId, 'Parking', 5_000),
      ).rejects.toMatchObject({ message: 'Only for a lease that is active.' });
    }));

  it('go on with the leases that come after, unless those say something else', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlord(client);
      const { id, unitId, tenantId } = await h.lease();
      const next = async (start: string, end: string) =>
        (
          await createLease(
            h.organizationId,
            unitId,
            tenantId,
            {
              ...{ startDate: d(start), endDate: d(end), monthlyRent: '1600.00' },
              ...{ deposit: '0', lateFee: '75.00', graceDays: 5 },
            },
            'ACTIVE',
            client,
          )
        ).id;
      await h.add(id, 'Parking', 5_000, ['2027-03']);
      const second = await next('2027-12-01', '2028-11-30');
      expect(await h.list(second)).toEqual([['Parking', 5_000, null, null]]);
      expect(await h.said(second)).toEqual([]);

      // What is over before it begins isn't there.
      await h.add(id, 'Discount', -10_000, ['2027-04', '2027-06']);
      await h.add(id, 'Storage', 1_000);
      await h.change(id, 'Parking', { cents: 6_000 }, '2027-05');
      expect(await h.list(second)).toEqual([
        ['Parking', 6_000, null, null],
        ['Storage', 1_000, null, null],
      ]);
      expect(await h.said(second)).toEqual([
        'Storage added: $10 a month',
        'Parking $50 → $60 from May 1, 2027',
      ]);
      // One after that takes it from there, and somebody's own word for it stays.
      await h.change(second, 'Parking', { cents: 8_000 });
      const third = await next('2028-12-01', '2029-11-30');
      await h.change(id, 'Parking', { cents: 7_000 });
      await h.remove(id, 'Storage');
      expect(await h.list(second)).toEqual([['Parking', 8_000, null, null]]);
      expect(await h.list(third)).toEqual([['Parking', 8_000, null, null]]);
      expect((await h.said(second)).slice(2)).toEqual(['Parking $60 → $80', 'Storage removed']);
      expect(await h.said(third)).toEqual(['Storage removed']);

      // Somebody else's lease of the same home is none of it.
      await terminateLease(h.organizationId, third, client, now, undefined, BY);
      const other = await h.lease({
        unitId,
        startDate: d('2029-01-01'),
        endDate: d('2029-12-31'),
      });
      await h.add(id, 'Bike room', 500);
      expect(await h.list(second)).toHaveLength(2);
      expect(await h.list(other.id)).toEqual([]);
    }));

  describe('of a lease that is written here', () => {
    /** A year from 2069 on, and the draft of the one after it. */
    async function written(client: PrismaClient) {
      const h = await createHome(client);
      const { organizationId } = h;
      const hand = byHand(client, organizationId);
      const { leaseId } = await createDraft(client, h, { startDate: '2069-01-01' });
      await activateLease(organizationId, leaseId, client);
      const renewal = async (change: Partial<WizardDraft> = {}) => {
        const draft = settle({
          ...(await renewalDraft(organizationId, leaseId, client))!,
          ...change,
        });
        const { id } = await createRenewalFromWizard(
          organizationId,
          leaseId,
          draft,
          'DRAFT',
          client,
        );
        return { id, draft };
      };
      /** What its editor opens with. */
      const inEditor = async (id: string) => {
        const lease = await client.lease.findUniqueOrThrow({
          where: { id },
          include: { draft: { select: { data: true } } },
        });
        return (storedDraft(lease) as WizardDraft).extras.map(({ name, cents }) => [name, cents]);
      };
      return { ...h, ...hand, ...signing(client, organizationId), leaseId, renewal, inEditor };
    }

    it('are in the rent of its first days', () =>
      rolledBack(prisma, async (client) => {
        const h = await createHome(client);
        const { leaseId } = await createDraft(client, h, {
          startDate: '2069-01-17',
          extras: [{ id: newId(), name: 'Parking', cents: 5_000, from: null, until: null }],
        });
        await activateLease(h.organizationId, leaseId, client);
        const [first] = await client.charge.findMany({ where: { leaseId, kind: 'RENT' } });
        // 15 of 31 days.
        expect(Number(first.amount)).toBe(750);
      }));

    it('are in the draft of its renewal, which follows until somebody changes it there', () =>
      rolledBack(prisma, async (client) => {
        const h = await written(client);
        await h.add(h.leaseId, 'Parking', 5_000);
        const { id, draft } = await h.renewal();
        expect(await h.list(id)).toEqual([['Parking', 5_000, null, null]]);
        expect(await h.inEditor(id)).toEqual([['Parking', 5_000]]);

        await h.change(h.leaseId, 'Parking', { cents: 6_000 });
        await h.add(h.leaseId, 'Storage', 1_000);
        expect(await h.list(id)).toEqual([
          ['Parking', 6_000, null, null],
          ['Storage', 1_000, null, null],
        ]);
        expect(await h.inEditor(id)).toEqual([
          ['Parking', 6_000],
          ['Storage', 1_000],
        ]);
        // Nobody reads about it in the activity of a draft.
        expect(await h.said(id)).toEqual([]);

        const [parking] = draft.extras;
        const saved = await saveLeaseDraft(
          h.organizationId,
          { leaseId: id, step: 5, draft: { ...draft, extras: [{ ...parking, cents: 9_000 }] } },
          client,
        );
        expect(saved).toMatchObject({ ok: true });
        await h.change(h.leaseId, 'Parking', { cents: 7_000 });
        await h.remove(h.leaseId, 'Storage');
        expect(await h.list(id)).toEqual([['Parking', 9_000, null, null]]);

        // It begins as it is written, and not with what the one before it has.
        const started = await activateDraftLease(
          h.organizationId,
          id,
          { ...draft, extras: [] },
          client,
        );
        expect(started).toMatchObject({ ok: true });
        expect(await h.list(id)).toEqual([]);
        expect(await h.list(h.leaseId)).toEqual([['Parking', 7_000, null, null]]);
      }));

    it('are not in somebody else’s draft for the same home', () =>
      rolledBack(prisma, async (client) => {
        const h = await written(client);
        const { leaseId } = await createDraft(client, h);
        await h.add(h.leaseId, 'Parking', 5_000);
        expect(await h.list(leaseId)).toEqual([]);
        expect(await h.inEditor(leaseId)).toEqual([]);
      }));

    it('go on with one that is signed on paper', () =>
      rolledBack(prisma, async (client) => {
        const h = await written(client);
        await h.add(h.leaseId, 'Parking', 5_000);
        const { leaseId } = await bringInLease(
          h.organizationId,
          h.unit.id,
          {
            ...{ known: [h.tenant.id], tenants: [], term: 'FIXED', rentDueDay: 1 },
            ...{ startDate: d('2070-01-01'), endDate: d('2070-12-31'), monthlyRent: '1500.00' },
            ...{ deposit: '0', depositPaid: false, lateFee: '0', graceDays: 5, chargedFrom: null },
          },
          BY,
          { client, now },
        );
        expect(await h.list(leaseId)).toEqual([['Parking', 5_000, null, null]]);
        await h.change(leaseId, 'Parking', { cents: 6_000 });
        expect(await h.read(leaseId)).toMatchObject({ eSignStatus: 'SIGNED_ELSEWHERE' });
      }));

    it('are what is signed, and a signature stands when they change later', () =>
      rolledBack(prisma, async (client) => {
        const h = await written(client);
        const { organizationId, leaseId } = h;
        const send = () => sendLeaseForSignature(organizationId, leaseId, client);
        const sent = async () =>
          (
            await client.leaseAgreement.findMany({
              where: { leaseId },
              orderBy: { version: 'asc' },
            })
          ).map(({ supersededAt, snapshot }) => [
            supersededAt ? 'void' : 'stands',
            ...agreementDocument(snapshot)
              .summary.charges.filter(({ label }) => /^(Parking|Storage)/.test(label))
              .map(({ label, when, amount }) => `${label}: ${amount}, ${when}`),
          ]);
        const isOut = async () =>
          (await extraChoices(organizationId, leaseId, { client, now }))!.sent;
        expect(await isOut()).toBe(false);
        await send();
        expect(await isOut()).toBe(true);
        const tenant = await h.session(h.account, h.tenant.id);
        await h.sign(leaseId, tenant);
        expect(await h.read(leaseId)).toMatchObject({ eSignStatus: 'PARTIALLY_SIGNED' });
        expect(await isOut()).toBe(true);

        // Nobody signs a lease that doesn't say what is charged.
        await h.add(leaseId, 'Parking', 5_000);
        expect(await h.read(leaseId)).toMatchObject({ eSignStatus: 'NOT_SENT' });
        expect(await isOut()).toBe(false);
        expect(await sent()).toEqual([['void']]);
        // The lease itself says it at once.
        expect(await h.inEditor(leaseId)).toEqual([['Parking', 5_000]]);
        await send();
        await h.sign(leaseId, tenant);
        await h.sign(leaseId, await h.session(h.owner));
        const parking = 'Parking: $50.00, 1st of each month';
        expect(await sent()).toEqual([['void'], ['stands', parking]]);
        expect(await isOut()).toBe(false);

        await h.add(leaseId, 'Storage', 1_000);
        await h.remove(leaseId, 'Parking');
        expect(await h.read(leaseId)).toMatchObject({ eSignStatus: 'SIGNED' });
        expect(await sent()).toEqual([['void'], ['stands', parking]]);
        // Its tenant finds both.
        const files = { list: async () => [] };
        const theirs = await loadTenantLease(tenant, { client, now: at('2069-02-10'), files });
        expect(theirs!.extras.map(({ name }) => name)).toEqual(['Storage']);
        expect(theirs!.whenSigned).toEqual({ extras: 'When signed: Parking $50' });
      }));
  });

  it('are taken by autopay up to what the tenant agreed to', () =>
    rolledBack(prisma, async (client) => {
      const h = await autopayLandlord(client);
      const { organizationId } = h;
      const lease = await h.lease();
      await h.autopay(lease);
      const agreesTo = async () =>
        (await rentedHomes(client, organizationId, lease.tenantId, due)).map(
          (home) => home.rentCents,
        );
      expect(await agreesTo()).toEqual([185_000]);
      const input = { id: newId(), name: 'Parking', cents: 5_000, from: '2027-01', until: null };
      await addExtra(organizationId, lease.id, input, { client, now: at('2026-12-10') });
      expect(await agreesTo()).toEqual([190_000]);
      await h.post(due);
      await h.round();
      expect(await h.paid(lease.id)).toEqual([[185_000, 'SUCCEEDED']]);
      expect(await h.open(lease.id)).toBe(5_000);
    }));

  it('are both there when two people add one at once, and each month is charged once', async () => {
    const { organizationId, ...h } = await createLandlord(prisma, now);
    try {
      const { id } = await h.lease({
        ...{ startDate: d('2027-03-01'), endDate: d('2028-02-29'), term: 'FIXED' },
        monthlyRent: `${RENT}.00`,
      });
      await h.post();
      const today = at('2027-04-01');
      const add = (name: string, client: PrismaClient) =>
        addExtra(
          organizationId,
          id,
          { id: newId(), name, cents: 5_000, from: null, until: null },
          { client, now: today },
        );
      await whileOpen(
        prisma,
        (tx) => add('Parking', inside(tx)),
        () => add('Storage', prisma),
      );
      const more = await prisma.lease.findUniqueOrThrow({ where: { id } });
      expect(readExtras(more.rentExtras).map(({ name }) => name)).toEqual(['Parking', 'Storage']);
      // The round that posts rent comes at the same time.
      await whileOpen(
        prisma,
        (tx) =>
          addExtra(
            organizationId,
            id,
            { id: newId(), name: 'Bike room', cents: 1_000, from: null, until: null },
            { client: inside(tx), now: at('2027-05-01') },
          ),
        () => h.post(at('2027-05-01')),
      );
      // Or it is at work already.
      const june = at('2027-06-01');
      await whileOpen(
        prisma,
        (tx) => ensureRentCharges(organizationId, june, inside(tx)),
        () =>
          addExtra(
            organizationId,
            id,
            { id: newId(), name: 'Pets', cents: 2_000, from: null, until: null },
            { client: prisma, now: june },
          ),
      );
      const charges = await prisma.charge.findMany({
        where: { leaseId: id },
        orderBy: { dueDate: 'asc' },
      });
      expect(
        charges.map(({ dueDate, amount }) => [dueDate.toISOString().slice(0, 7), Number(amount)]),
      ).toEqual([
        ['2027-03', 1630],
        ['2027-04', 1630],
        ['2027-05', 1630],
        ['2027-06', 1630],
      ]);
    } finally {
      await prisma.organization.delete({ where: { id: organizationId } });
    }
  });
});
