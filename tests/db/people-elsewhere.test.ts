import type { PrismaClient } from '@prisma/client';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { leaseAgreements } from '@/components/lease-signing/LeaseAgreementList';
import { sendAutopayMails } from '@/lib/autopay/mail';
import { rentedHomes } from '@/lib/autopay/store';
import { takeAutopay } from '@/lib/autopay/take';
import { buildAgreementAccessWhere, buildLeaseAccessWhere } from '@/lib/auth/policy';
import type { Viewer } from '@/lib/auth/areas';
import type { Person } from '@/lib/auth/person';
import type { AuthSession } from '@/lib/auth/session';
import { connect } from '@/lib/db/connect';
import { search } from '@/lib/find/search';
import { conditionOf } from '@/lib/condition/load';
import { addNote } from '@/lib/condition/store';
import { addPerson, moveOut } from '@/lib/leases/people';
import { recordRefund } from '@/lib/ledger/refunds-by-hand';
import type { OpenChannel } from '@/lib/mail/channel';
import { sendRepairMails } from '@/lib/maintenance/news';
import { membersOf } from '@/lib/messages/core';
import { loadPeople, sharedHomes } from '@/lib/messages/load';
import type { ReminderTransport } from '@/lib/notifications/reminder-transport';
import { MockPaymentsProvider } from '@/lib/providers/mock';
import { loadTenantPayView } from '@/lib/tenant-pay';
import {
  findTenantLeaseForPortal,
  loadFormerHome,
  loadTenantHome,
  loadTenantLease,
} from '@/lib/tenant-portal';
import { organizationTenants } from '@/lib/tenants/queries';
import { helper, manager } from '../support/team';
import { d } from './landlord';
import { keepsGoing, rolledBack } from './rolled-back';
import { ruleLandlord } from './rule-landlord';

const at = (day: string) => new Date(`${day}T15:00:00.000Z`);
const now = at('2027-03-10');
const iso = (date: Date | null | undefined) => date?.toISOString().slice(0, 10);

/** What the rest of the app makes of who lives together, and since when. */
describe.skipIf(process.env.RUN_DB_INTEGRATION !== '1')(
  'people of a lease elsewhere in the app (PostgreSQL)',
  () => {
    const prisma = connect();
    afterAll(() => prisma.$disconnect());

    /** Alex lives alone, and Dana and Kim share the home that this is about. Rent was paid so far. */
    async function office(client: PrismaClient) {
      const h = await ruleLandlord(client, now);
      const { organizationId, jordan } = h;
      type Person = typeof h.dana;
      const options = { client, now, actorName: jordan.name };
      const session = (who: Person) =>
        ({
          role: 'TENANT',
          organizationId,
          tenantId: who.id,
          subjectId: `user-${who.id}`,
        }) as const;
      const userOf = async (who: Person) =>
        (await client.tenant.findUniqueOrThrow({ where: { id: who.id } })).userId!;
      const signedIn = async (who: Person) =>
        ({ ...session(who), subjectId: await userOf(who) }) as unknown as AuthSession;
      const find = async (typed: string, when = now, who: Viewer = manager(organizationId)) =>
        (await search(who, typed, { client, now: when })).people.map(
          ({ title, sub, href }) => `${title} · ${sub} · ${href.split('?')[0]}`,
        );
      /** The manager's list: who lives or lived in which home, and until when. */
      const listed = async (when = now) =>
        (await organizationTenants(organizationId, client, when).loadRows()).map(
          ({ name, status, unit, lease }) =>
            `${name}: ${unit?.number} ${status === 'PAST' ? 'left' : 'to'} ${iso(lease?.endDate)}`,
        );
      /** Both sides sign the lease in the app. */
      const contract = async (leaseId: string, tenants: Person[]) => {
        const olive = await h.user('Olive Owner', 'MANAGER');
        await client.property.update({
          where: { id: h.propertyId },
          data: { ownerId: olive.id },
        });
        const parties = [
          {
            ...{ role: 'OWNER' as const, tenantId: null, userId: olive.id },
            ...{ expectedName: olive.name, expectedEmail: olive.email },
          },
        ];
        const signers = await Promise.all(
          tenants.map(async (who) => ({
            ...{ role: 'TENANT' as const, tenantId: who.id, userId: await userOf(who) },
            ...{ expectedName: who.name, expectedEmail: who.email },
          })),
        );
        const all = [...parties, ...signers];
        const { id } = await client.leaseAgreement.create({
          data: {
            ...{ organizationId, leaseId, version: 1, snapshotHash: 'a'.repeat(64) },
            ...{ snapshot: { parties: all }, parties: { create: all } },
          },
        });
        const signedAt = at('2026-08-20');
        for (const { userId, expectedName: fullName, expectedEmail: email } of all)
          await client.leaseAgreementParty.updateMany({
            where: { agreementId: id, userId },
            data: {
              ...{ signedAt, fullName, email, phone: '(512) 555-0100' },
              ...{ consent: true, consentVersion: '1', authenticatedSubjectId: userId },
              ...{ authenticatedEmail: email, authenticationVersion: 1, sessionIssuedAt: 1 },
            },
          });
        await client.leaseAgreement.update({ where: { id }, data: { signedAt } });
      };
      const who = async (when = now) => {
        const { buildings, others } = await loadPeople(organizationId, { client, now: when });
        return {
          homes: buildings.flatMap(({ homes }) =>
            homes.map(({ no, people }) => [no, ...people.map(({ name }) => name).sort()].join(' ')),
          ),
          others: others.map(({ people, home, left }) =>
            [people[0].name, home, ...(left ? ['left'] : [])].join(' · '),
          ),
        };
      };
      const send = vi.fn<ReminderTransport['send']>(async () => ({ status: 'ACCEPTED' }));
      const live: OpenChannel = {
        mode: 'live',
        origin: 'https://rent.example.test',
        transport: { name: 'smtp', send } as unknown as ReminderTransport,
      };
      const sent = () =>
        send.mock.calls.map(([{ recipient, subject }]) => `${recipient.split('.')[0]}: ${subject}`);
      return {
        ...{ ...h, options, contract, session, signedIn, userOf },
        ...{ find, listed, who, live, send, sent },
      };
    }
    type Office = Awaited<ReturnType<typeof office>>;
    const check = (title: string, run: (o: Office, client: PrismaClient) => Promise<void>) =>
      it(title, () =>
        rolledBack(prisma, async (transaction) => {
          const client = keepsGoing(transaction);
          await run(await office(client), client);
        }),
      );

    describe('somebody who left while the others stayed', () => {
      check('is found as someone who moved out, on that day', async (o) => {
        const { organizationId, kim, dana, shared, options } = o;
        expect(await o.find('kim')).toEqual(['Kim Lee · Maple Court 102 · /properties']);
        await moveOut(organizationId, shared.id, kim.id, d('2027-02-28'), options);

        expect(await o.find('kim')).toEqual([`Kim Lee · Moved out · /tenants/${kim.id}`]);
        expect(await o.find('dana')).toEqual(['Dana Das · Maple Court 102 · /properties']);
        // A helper who has only the repairs looks for those who live somewhere.
        expect(await o.find('kim', now, helper(organizationId, 'REPAIRS'))).toEqual([]);

        expect(await o.listed()).toEqual([
          'Alex Rivera: 101 to 2027-08-31',
          'Dana Das: 102 to 2027-08-31',
          'Kim Lee: 102 left 2027-02-28',
          'Sam Castillo: 1 to 2027-08-31',
        ]);
        // Of a conversation that they were all in, they are the one who left.
        const both = membersOf([dana.id, kim.id]);
        const homes = await sharedHomes(organizationId, [both, dana.id, kim.id], o.options);
        expect([both, dana.id, kim.id].map((key) => homes.get(key))).toMatchObject([
          { name: 'Maple Court 102', left: true },
          { name: 'Maple Court 102', left: false },
          { name: 'Maple Court 102', left: true },
        ]);
        expect(await o.who()).toEqual({
          homes: ['101 Alex Rivera', '102 Dana Das', '1 Sam Castillo'],
          others: ['Kim Lee · Maple Court 102 · left'],
        });
      });

      check(
        'keeps what was paid while they lived there, and what went back of it',
        async (o, client) => {
          const { organizationId, dana, kim, shared, options } = o;
          const robin = await o.resident('Robin Hale');
          await client.payment.deleteMany({ where: { organizationId, leaseId: shared.id } });
          await o.pay(shared.id, '1000', '2027-01-02');
          const { id: february } = await o.pay(shared.id, '2000', '2027-02-03');
          await moveOut(organizationId, shared.id, kim.id, d('2027-02-28'), options);
          const joined = { known: robin.id, joined: d('2027-03-05') };
          await addPerson(organizationId, shared.id, joined, options);
          await o.pay(shared.id, '3000', '2027-03-08');
          await recordRefund(
            organizationId,
            { paymentId: february, key: 'too-much' },
            {
              ...{ amountCents: 5_000, refundedOn: d('2027-03-09'), paidWith: 'CASH' },
              ...{ checkNumber: null, note: null },
            },
            { client, now },
          );
          await o.post(now);
          const page = async (id: string) => {
            const detail = await organizationTenants(organizationId, client, now).detail(id);
            return detail!.leases[0];
          };
          const paid = async (id: string) =>
            (await page(id)).history.map(({ date, amountCents, refunds }) => [
              ...[
                iso(date),
                amountCents,
                ...refunds.map((one) => [iso(one.date), one.amountCents]),
              ],
            ]);
          const [january, march] = [
            ['2027-01-02', 100_000],
            ['2027-03-08', 300_000],
          ];
          const back = ['2027-02-03', 200_000, ['2027-03-09', 5_000]];
          expect(await paid(dana.id)).toEqual([march, back, january]);
          expect(await paid(kim.id)).toEqual([back, january]);
          expect(await paid(robin.id)).toEqual([march]);
          // What is owed is owed by the lease, whoever of them looks at it.
          const { balanceCents } = await page(dana.id);
          // Rent since January, less what was paid and not given back.
          expect(balanceCents).toBe(3 * 185_000 - 595_000);
          for (const { id } of [kim, robin])
            expect((await page(id)).balanceCents).toBe(balanceCents);
          // A helper without the books is told nothing of it.
          const without = organizationTenants(organizationId, client, now, {
            ...{ money: false, files: {} },
          });
          expect((await without.detail(dana.id))!.leases[0]).toMatchObject({
            ...{ history: [], payments: [], charges: [], balanceCents: 0 },
          });
        },
      );

      check('has no home to look at, and only what they signed', async (o, client) => {
        const { organizationId, kim, dana, shared, options } = o;
        await o.contract(shared.id, [dana, kim]);
        await moveOut(organizationId, shared.id, kim.id, d('2027-02-28'), {
          ...{ ...options, signatures: 'keep' },
        });
        const scope = o.session(kim);
        const at = { client, now };
        expect(await findTenantLeaseForPortal(scope, at)).toBeNull();
        expect(await findTenantLeaseForPortal(scope, { ...at, orLast: true })).toBeNull();
        expect(await findTenantLeaseForPortal(scope, { ...at, leaseId: shared.id })).toBeNull();
        expect(await loadTenantHome(scope, now, client)).toBeNull();
        expect(await loadFormerHome(scope, now, client)).toBeNull();
        // What is paid and owed there is between the landlord and the others.
        expect(await loadTenantPayView(organizationId, kim.id, now, client)).toBeNull();
        expect(await rentedHomes(client, organizationId, kim.id, now)).toEqual([]);

        const rows = async (who: typeof kim) =>
          (await leaseAgreements(await o.signedIn(who), client)).map(({ lease, state, left }) => [
            ...[iso(lease.startDate), iso(lease.endDate), lease.documents.length],
            ...[state?.label, state?.action, left],
          ]);
        expect(await rows(kim)).toEqual([['2026-09-01', '2027-02-28', 0, 'Ended', 'View', true]]);
        expect((await rows(dana)).map((row) => row.at(-1))).toEqual([false]);

        const reads = (where: ReturnType<typeof buildLeaseAccessWhere>) =>
          client.lease.count({ where: where! });
        const read = (who: typeof kim) => buildAgreementAccessWhere(o.session(who), shared.id);
        expect(await reads(read(kim))).toBe(1);
        expect(await reads(read(dana))).toBe(1);
        expect(await reads(read(o.alex))).toBe(0);
        expect(await reads(buildLeaseAccessWhere(scope, shared.id))).toBe(0);
        const elsewhere = { ...scope, organizationId: 'another' };
        expect(await reads(buildAgreementAccessWhere(elsewhere, shared.id))).toBe(0);
      });

      check('gets no more emails about the home, and is told no more rules', async (o, client) => {
        const { organizationId, kim, shared, jordan, options } = o;
        const userId = await o.userOf(kim);
        const { id } = await client.maintenanceRequest.create({
          data: {
            ...{ organizationId, propertyId: o.propertyId, unitId: shared.unitId },
            ...{ tenantId: kim.id, title: 'The sink leaks', createdAt: at('2027-03-08') },
          },
        });
        const event = (actorId: string, kind: 'CREATED' | 'COMMENT', when: Date) =>
          client.maintenanceEvent.create({
            data: {
              ...{ organizationId, maintenanceRequestId: id, actorId, kind, createdAt: when },
              body: kind === 'COMMENT' ? 'Somebody comes tomorrow.' : null,
            },
          });
        await event(userId, 'CREATED', at('2027-03-08'));
        await event(jordan.id, 'COMMENT', at('2027-03-09'));
        const news = async (when: Date) => {
          o.send.mockClear();
          await sendRepairMails(organizationId, o.live, { client, now: when });
          return o.sent().filter((text) => text.startsWith('kim'));
        };
        expect(await news(now)).toHaveLength(1);
        await event(jordan.id, 'COMMENT', at('2027-03-10'));
        await moveOut(organizationId, shared.id, kim.id, d('2027-03-10'), options);
        expect(await news(new Date(now.getTime() + 3_600_000))).toEqual([]);

        await o.add({ title: 'No bikes in the hall', from: '2027-05-01' }, 120);
        expect(await o.round(121)).toEqual([
          'Alex: New house rule: No bikes in the hall',
          'Dana: New house rule: No bikes in the hall',
          'Sam: New house rule: No bikes in the hall',
        ]);
      });
    });

    describe('somebody who came later', () => {
      check(
        'has the home from that day on, and what was before isn’t theirs',
        async (o, client) => {
          const { organizationId, shared, options } = o;
          const old = await client.maintenanceRequest.create({
            data: {
              ...{ organizationId, propertyId: o.propertyId, unitId: shared.unitId },
              ...{ tenantId: o.kim.id, title: 'Broken window', createdAt: at('2027-01-15') },
            },
          });
          const { id: rule } = await o.add({ title: 'Quiet hours', from: '2027-05-01' });
          await o.round(1);
          const robin = await o.resident('Robin Hale');
          await addPerson(
            organizationId,
            shared.id,
            { known: robin.id, joined: d('2027-03-05') },
            { ...options, now: new Date(now.getTime() + 10 * 60_000) },
          );
          const home = await loadTenantHome(o.session(robin), now, client);
          expect(home).toMatchObject({ leaseId: shared.id, repairs: { open: [], report: true } });
          const theirs = await loadTenantHome(o.session(o.dana), now, client);
          expect(theirs!.repairs.open.map(({ id }) => id)).toEqual([old.id]);
          const lease = await loadTenantLease(o.session(robin), {
            ...{ client, now },
            files: { list: async () => [] },
          });
          expect(lease).toMatchObject({ coTenants: ['Dana Das', 'Kim Lee'] });

          expect(await o.listed()).toContain('Robin Hale: 102 to 2027-08-31');
          const detail = await organizationTenants(organizationId, client, now).detail(robin.id);
          expect(iso(detail?.leases[0].from)).toBe('2027-03-05');
          expect((await o.who()).homes).toContain('102 Dana Das Kim Lee Robin Hale');
          // Everybody was told before they came: they are the one who still has to be.
          expect(await o.told(rule, 20)).toMatchObject({ missed: 'Robin Hale', again: true });
          await o.tell(rule, 21);
          expect(await o.round(22)).toEqual(['Robin: House rule: Quiet hours']);
        },
      );

      check('says how the home was, with those who live there now', async (o, client) => {
        const { organizationId, shared, options } = o;
        const robin = await o.resident('Robin Hale');
        const report = await o.start(o.jordan, shared.id);
        const when = { client, now };
        await addNote(o.jordan, await o.room(report, 'Kitchen'), 'A scratch by the door', when);
        await addPerson(
          organizationId,
          shared.id,
          { known: robin.id, joined: d('2027-03-05') },
          options,
        );
        await moveOut(organizationId, shared.id, o.kim.id, d('2027-03-06'), options);
        const says = (who: Person) => conditionOf(who, shared.id, when);
        for (const who of [o.jordan, o.dana, robin])
          expect((await says(who)).find(({ at }) => at === 'MOVE_IN')?.who).toEqual([
            ...['Dana Das', 'Robin Hale'],
          ]);
        expect(await says(o.kim)).toEqual([]);
      });
    });

    describe('somebody whom the renewal left out', () => {
      /** Dana goes on alone from September; Kim's name isn't on that lease. */
      const renewed = async (o: Office, client: PrismaClient) => {
        const { organizationId, shared, dana, kim } = o;
        const next = await o.lives([dana], '2027-09-01', {
          ...{ unitId: shared.unitId, createdAt: d('2027-08-01') },
        });
        const autopay = await client.autopay.create({
          data: {
            ...{ organizationId, tenantId: kim.id, unitId: shared.unitId, upTo: '1850.00' },
            ...{ since: at('2027-07-10'), agreedAt: at('2027-07-10') },
            paymentMethodId: await o.method(kim.id),
          },
        });
        return { next, autopay };
      };
      const before = at('2027-08-20');
      const after = at('2027-09-10');

      check('lives there until it begins, and then has moved out', async (o, client) => {
        const { organizationId, kim, shared } = o;
        await renewed(o, client);
        const lease = async (when: Date, orLast = false) =>
          (await findTenantLeaseForPortal(o.session(kim), { client, now: when, orLast }))?.id;
        expect(await lease(before)).toBe(shared.id);
        expect(await o.find('kim', before)).toEqual(['Kim Lee · Maple Court 102 · /properties']);
        expect(await lease(after)).toBeUndefined();
        // Their own papers stay theirs.
        expect(await lease(after, true)).toBe(shared.id);
        expect(await o.find('kim', after)).toEqual([`Kim Lee · Moved out · /tenants/${kim.id}`]);
        expect(await o.who(after)).toMatchObject({ others: ['Kim Lee · Maple Court 102 · left'] });
        expect(await o.listed(before)).toContain('Kim Lee: 102 to 2027-08-31');
        expect(await o.listed(after)).toContain('Kim Lee: 102 left 2027-08-31');
        expect(await o.listed(after)).toContain('Dana Das: 102 to 2028-08-31');
        const pay = await loadTenantPayView(organizationId, kim.id, after, client);
        expect(pay).toMatchObject({ leaseId: shared.id, over: true, next: null });
        expect(await rentedHomes(client, organizationId, kim.id, after)).toEqual([]);
        expect(await rentedHomes(client, organizationId, kim.id, before)).toHaveLength(1);
      });

      check('stops paying by themselves, and is told so', async (o, client) => {
        const { organizationId } = o;
        const { autopay } = await renewed(o, client);
        const provider = new MockPaymentsProvider();
        const round = async (when: Date) => {
          await takeAutopay(organizationId, { client, now: when, provider });
          const { stoppedAt } = await client.autopay.findUniqueOrThrow({
            where: { id: autopay.id },
          });
          return iso(stoppedAt);
        };
        expect(await round(before)).toBeUndefined();
        expect(await round(after)).toBe('2027-09-10');
        o.send.mockClear();
        await sendAutopayMails(organizationId, o.live, { client, now: after });
        const [mail] = o.send.mock.calls.map(([one]) => one);
        expect(o.sent()).toEqual(['kim: Autopay is off for Maple Court · Unit 102']);
        // Not because they turned it off: there is no more rent for them to pay there.
        expect(mail.body).not.toContain('From now on, you pay your rent yourself.');
      });
    });
  },
);
