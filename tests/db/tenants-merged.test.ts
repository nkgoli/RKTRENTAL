import { randomUUID } from 'node:crypto';
import type { Prisma, PrismaClient, User } from '@prisma/client';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { tenantLogin } from '@/lib/auth/accounts';
import { hydrateCurrentSession } from '@/lib/auth/server-session';
import { connect } from '@/lib/db/connect';
import {
  getLeaseSignStatus,
  readSigningAgreement,
  sendLeaseForSignature,
} from '@/lib/esign/service';
import { homeName } from '@/lib/homes/plan';
import { keepSignatures } from '@/lib/leases/terms';
import type { OpenChannel } from '@/lib/mail/channel';
import { lockTalks, mergeTalks } from '@/lib/messages/merge';
import { sendMessageMails } from '@/lib/messages/news';
import { keepUnread, markSeen, sendMessage } from '@/lib/messages/store';
import { lockTenantContacts } from '@/lib/tenants/identity';
import { mergeChoices, mergeTenant } from '@/lib/tenants/merge';
import { agreed, at, autopayLandlord, due } from './autopay-landlord';
import { createDraft, createHome } from './home';
import { d } from './landlord';
import { messageLandlord } from './message-landlord';
import { namedIn, refersTo } from './named-in';
import { notesOn } from './notes';
import { rolledBack } from './rolled-back';
import { signing } from './signing';
import { inside, whileOpen } from './while-open';

/** Two entries of one person become one. Nothing of either is lost, and nothing names what went. */
const now = at('12-05T15:00');
const by = 'Jordan Mills';

async function office(client: PrismaClient) {
  const landlord = await messageLandlord(client, now);
  const { organizationId } = landlord;
  return {
    ...landlord,
    client,
    merge: (id: string, intoId: string, money = true) =>
      mergeTenant({ organizationId, name: by }, id, intoId, { client, now, money }),
    read: (id: string) =>
      client.tenant.findUniqueOrThrow({
        where: { id },
        include: {
          user: true,
          leases: { orderBy: { leaseId: 'asc' } },
          formerLeases: { orderBy: { leaseId: 'asc' } },
          notes: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] },
        },
      }),
    change: (id: string, data: Prisma.TenantUncheckedUpdateInput) =>
      client.tenant.update({ where: { id }, data }),
    /** How a home is called: "Maple Court 101". */
    homeOf: async (id: string) =>
      homeName(
        await client.unit.findUniqueOrThrow({
          where: { id },
          select: { number: true, isImplicit: true, property: { select: { name: true } } },
        }),
      ),
  };
}
type Office = Awaited<ReturnType<typeof office>>;

describe.skipIf(process.env.RUN_DB_INTEGRATION !== '1')('one tenant of two (PostgreSQL)', () => {
  const [prisma, other] = [connect(), connect()];
  afterAll(() => Promise.all([prisma.$disconnect(), other.$disconnect()]));
  beforeEach(() => {
    vi.stubEnv('ROCKETRENTAL_AUTH_SECRET', 'disposable-test-only-invite-signing-secret');
    return () => vi.unstubAllEnvs();
  });
  const test = (run: (h: Office) => Promise<void>) =>
    rolledBack(prisma, async (client) => run(await office(client)));

  it('takes over every record that can name a tenant', async () => {
    // Another column here has to be moved in `tenants/merge.ts` and looked at in `removal.ts`.
    expect(await refersTo(prisma, 'Tenant')).toEqual([
      ...['Application.promotedTenantId', 'Autopay.tenantId', 'ConversationTenant.tenantId'],
      ...['FormerTenant.tenantId', 'LeaseAgreementParty.tenantId', 'LeaseEvent.tenantId'],
      ...['LeaseTenant.tenantId', 'MaintenanceRequest.tenantId', 'PaymentMethod.tenantId'],
      'TenantNote.tenantId',
    ]);
    expect(await refersTo(prisma, 'User')).toEqual([
      ...['ConversationReader.userId', 'LeaseAgreementParty.userId', 'MaintenanceEvent.actorId'],
      ...['PaymentReminderPreview.managerId', 'Property.ownerId', 'Tenant.userId'],
    ]);
  });

  it('has everything that either had', () =>
    test(async (h) => {
      const { client, organizationId, jordan, alex, own, lives, tenant, method, merge, read } = h;
      const from = await tenant('Alex J. Rivera');
      await h.change(from, {
        ...{ email: 'old@example.test', phone: '(512) 555-0147' },
        ...{ emergencyContactName: 'Ann', emergencyContactPhone: '(512) 555-0100' },
        createdAt: d('2025-01-01'),
      });
      const their = { organizationId, tenantId: from };
      const ended = await lives([{ id: from }], '2025-06-01', { status: 'ENDED' });
      const left = await lives([h.dana], '2025-06-01');
      await client.formerTenant.create({
        data: { ...their, leaseId: left.id, isPrimary: true, leftOn: d('2025-12-31') },
      });
      const note = { ...their, authorName: 'Casey', createdAt: at('12-01T10:00') };
      await client.tenantNote.create({ data: { ...note, body: 'Has a dog' } });
      await client.tenantNote.create({
        data: { ...note, tenantId: alex.id, body: 'Works nights', createdAt: at('12-02T10:00') },
      });
      await client.leaseEvent.create({ data: { ...their, leaseId: ended.id, kind: 'NOTE' } });
      const place = { organizationId, propertyId: h.propertyId, unitId: ended.unitId };
      const repair = await client.maintenanceRequest.create({
        data: { ...place, title: 'Leak', tenantId: from },
      });
      const paysWith = await method(from, 'card');
      const autopay = await client.autopay.create({
        data: {
          ...{ ...their, unitId: ended.unitId, paymentMethodId: paysWith },
          ...{ upTo: '1850.00', since: agreed, agreedAt: agreed, stoppedAt: now },
        },
      });
      const application = await client.application.create({
        data: {
          ...{ organizationId, unitId: ended.unitId, applicantName: 'Alex' },
          ...{ applicantEmail: 'old@example.test', status: 'APPROVED' },
          ...{ promotedTenantId: from, promotedAt: now, promotedBy: by },
        },
      });
      const reminder = await client.paymentReminderPreview.create({
        data: {
          ...{ ...place, leaseId: ended.id, managerId: jordan.id, channel: 'EMAIL' },
          ...{ fingerprint: 'once', snapshot: {}, expiresAt: now },
          attempts: {
            create: {
              ...{ tenantId: from, recipient: 'old@example.test', subject: 'Rent', body: 'Due' },
              provider: 'mock',
            },
          },
        },
        include: { attempts: true },
      });
      const roomId = await h.room(await h.start(jordan, own.id), 'Kitchen');
      const entry = { organizationId, roomId, by: 'Alex', byId: from };
      const written = await client.conditionEntry.create({
        data: { ...entry, side: 'TENANT', text: 'Scratched' },
      });

      expect(await merge(from, alex.id)).toEqual({ saved: true, tenantId: alex.id });
      expect(await namedIn(client, from)).toEqual([]);
      const after = await read(alex.id);
      expect(after).toMatchObject({
        // They go by the entry that was chosen. What it lacked comes from the other.
        ...{ name: 'Alex Rivera', email: alex.email, phone: '(512) 555-0147' },
        ...{ emergencyContactName: 'Ann', emergencyContactPhone: '(512) 555-0100' },
        createdAt: d('2025-01-01'),
        user: { email: alex.email, passwordHash: 'scrypt$hash' },
      });
      expect(after.leases.map(({ leaseId }) => leaseId)).toEqual([own.id, ended.id].sort());
      expect(after.formerLeases).toMatchObject([
        { leaseId: left.id, isPrimary: true, leftOn: d('2025-12-31') },
      ]);
      expect(after.notes.map(({ authorName, body }) => [authorName, body])).toEqual([
        ['Casey', 'Has a dog'],
        ['Casey', 'Works nights'],
        [by, 'Merged with Alex J. Rivera · old@example.test'],
      ]);
      const whose = { tenantId: alex.id };
      expect(
        await client.maintenanceRequest.findUniqueOrThrow({ where: { id: repair.id } }),
      ).toMatchObject(whose);
      expect(
        await client.paymentMethod.findUniqueOrThrow({ where: { id: paysWith } }),
      ).toMatchObject(whose);
      expect(await client.autopay.findUniqueOrThrow({ where: { id: autopay.id } })).toMatchObject({
        ...whose,
        stoppedAt: now,
      });
      expect(
        await client.application.findUniqueOrThrow({ where: { id: application.id } }),
      ).toMatchObject({ promotedTenantId: alex.id });
      expect(
        await client.paymentReminderAttempt.findUniqueOrThrow({
          where: { id: reminder.attempts[0].id },
        }),
      ).toMatchObject(whose);
      expect(
        await client.conditionEntry.findUniqueOrThrow({ where: { id: written.id } }),
      ).toMatchObject({ byId: alex.id });
      // The leases they came with say what became of the name.
      const said = async (leaseId: string) =>
        (await notesOn(client, { leaseId, message: { not: null } })).map((event) => [
          ...[event.actorName, event.message],
        ]);
      expect(await said(ended.id)).toEqual([[by, 'Alex J. Rivera is now Alex Rivera']]);
      expect(await said(own.id)).toEqual([]);
    }));

  it('is asked for in words when it can’t be done', () =>
    test(async (h) => {
      const { client, alex, dana, merge } = h;
      const choose = { problems: { into: 'Choose a tenant.' } };
      expect(await merge(alex.id, '')).toEqual(choose);
      expect(await merge(alex.id, alex.id)).toEqual(choose);
      const theirs = await office(client);
      const gone = 'This tenant was deleted.';
      expect(await merge(alex.id, theirs.alex.id)).toEqual({ problems: { into: gone } });
      expect(await merge(theirs.alex.id, alex.id)).toEqual({ problems: {}, message: gone });
      for (const { id } of [alex, dana, theirs.alex]) expect((await h.read(id)).notes).toEqual([]);
    }));

  describe('on leases', () => {
    it('is there once where both were, as whoever was there longer', () =>
      test(async (h) => {
        const { client, organizationId, alex, kim, lives, tenant, merge, read } = h;
        const from = await tenant('Alex J. Rivera');
        const both = await lives([kim, alex, { id: from }], '2024-09-01');
        const where = { leaseId: both.id, tenantId: from };
        await client.leaseTenant.updateMany({
          where: { leaseId: both.id, tenantId: alex.id },
          data: { joinedOn: d('2024-11-01'), addedAt: at('12-02T10:00') },
        });
        await client.leaseTenant.updateMany({
          where,
          data: { joinedOn: d('2024-10-01'), addedAt: at('12-01T10:00') },
        });
        // One of them has left, the other is still there.
        const stayed = await lives([alex], '2023-09-01');
        const last = { organizationId, tenantId: from, isPrimary: false };
        await client.formerTenant.create({
          data: { ...last, leaseId: stayed.id, joinedOn: d('2023-10-01'), leftOn: d('2024-01-31') },
        });
        // Both have left.
        const gone = await lives([kim], '2022-09-01');
        const former = (tenantId: string, leftOn: string, isPrimary: boolean) =>
          client.formerTenant.create({
            data: { ...last, tenantId, isPrimary, leaseId: gone.id, leftOn: d(leftOn) },
          });
        await former(from, '2023-06-30', true);
        await former(alex.id, '2023-01-31', false);
        // The other was the primary tenant, before Kim took over.
        const passed = await lives([kim, alex], '2021-09-01');
        await client.formerTenant.create({
          data: { ...last, isPrimary: true, leaseId: passed.id, leftOn: d('2022-01-31') },
        });

        expect(await merge(from, alex.id)).toMatchObject({ saved: true });
        const after = await read(alex.id);
        const on = (leaseId: string) => after.leases.find((one) => one.leaseId === leaseId);
        expect(on(both.id)).toMatchObject({
          ...{ isPrimary: false, joinedOn: d('2024-10-01'), addedAt: at('12-01T10:00') },
        });
        // From the start, as the one who has the lease.
        expect(on(stayed.id)).toMatchObject({ isPrimary: true, joinedOn: null, addedAt: null });
        expect(on(passed.id)).toMatchObject({ isPrimary: false });
        expect(after.formerLeases).toMatchObject([
          { leaseId: gone.id, isPrimary: true, joinedOn: null, leftOn: d('2023-06-30') },
        ]);
        expect(await client.leaseTenant.count({ where: { leaseId: both.id } })).toBe(2);
      }));

    it('leaves every signature as it was', () =>
      test(async (h) => {
        const { client, organizationId, own, alex, tenant, lives, merge } = h;
        const from = await tenant('Alex J. Rivera');
        const elsewhere = await lives([{ id: from }], '2025-06-01', {
          ...{ eSignStatus: 'SIGNED_ELSEWHERE', signedAt: d('2025-05-20') },
        });
        const before = await client.lease.findMany({
          where: { organizationId },
          orderBy: { id: 'asc' },
          select: { id: true, eSignStatus: true, signedAt: true, termsSnapshot: true },
        });
        expect(await merge(from, alex.id)).toMatchObject({ saved: true });
        const after = await client.lease.findMany({
          where: { organizationId },
          orderBy: { id: 'asc' },
          select: { id: true, eSignStatus: true, signedAt: true, termsSnapshot: true },
        });
        expect(after).toEqual(before);
        expect(before.map(({ id }) => id)).toEqual(expect.arrayContaining([own.id, elsewhere.id]));
      }));

    /** Tom, who can be asked to sign, and an entry of somebody who may be the same. */
    async function twice(client: PrismaClient) {
      const h = await createHome(client);
      const { organizationId, tenant } = h;
      const entry = async (name: string, passwordHash: string | null = null) => {
        const email = `${randomUUID()}@example.test`;
        const user = await client.user.create({
          data: { organizationId, role: 'TENANT', name, email, passwordHash },
        });
        const data = { organizationId, name, email, userId: user.id };
        return { ...(await client.tenant.create({ data })), user };
      };
      const stands = async (leaseId: string) => {
        const { status } = await getLeaseSignStatus(organizationId, leaseId, client);
        const lease = await client.lease.findUniqueOrThrow({
          where: { id: leaseId },
          include: { draft: true, tenants: true },
        });
        return { status, lease };
      };
      const merge = (id: string, intoId: string) =>
        mergeTenant({ organizationId, name: by }, id, intoId, { client, now, money: true });
      return { ...h, ...signing(client, organizationId), tom: tenant, entry, stands, merge };
    }

    it('is written into every draft', () =>
      rolledBack(prisma, async (client) => {
        const h = await twice(client);
        const thomas = await h.entry('Thomas Tenant');
        const { leaseId } = await createDraft(client, h);
        expect(await h.merge(h.tom.id, thomas.id)).toEqual({ saved: true, tenantId: thomas.id });
        const { lease } = await h.stands(leaseId);
        expect(lease.draft!.data).toMatchObject({
          draft: {
            ...{ tenantIds: [thomas.id], primaryTenantId: thomas.id },
            tenantNames: 'Thomas Tenant',
          },
        });
        expect(JSON.stringify(lease.termsSnapshot)).toContain('Thomas Tenant');
        expect(JSON.stringify(lease.termsSnapshot)).not.toContain('Tom Tenant');
        expect(await namedIn(client, h.tom.id)).toEqual([]);
        // It can go out right away.
        await sendLeaseForSignature(h.organizationId, leaseId, client);
        expect((await h.stands(leaseId)).status).toBe('SENT');
      }));

    it('is there once in a draft that had both', () =>
      rolledBack(prisma, async (client) => {
        const h = await twice(client);
        const [thomas, kim] = [await h.entry('Thomas Tenant'), await h.entry('Kim Lee')];
        const people = [h.tom, kim, thomas];
        const { leaseId } = await createDraft(client, h, {
          ...{ tenantIds: people.map(({ id }) => id), primaryTenantId: h.tom.id },
          tenantNames: people.map(({ name }) => name).join(', '),
        });
        // An old one, without wording: nothing writes it anew.
        await client.leaseDraft.update({
          where: { leaseId },
          data: {
            data: {
              renewId: null,
              draft: { tenantIds: people.map(({ id }) => id), primaryTenantId: h.tom.id },
            },
          },
        });
        expect(await h.merge(h.tom.id, thomas.id)).toMatchObject({ saved: true });
        const { lease } = await h.stands(leaseId);
        expect(lease.draft!.data).toEqual({
          renewId: null,
          draft: { tenantIds: [thomas.id, kim.id], primaryTenantId: thomas.id },
        });
        expect(lease.tenants).toHaveLength(2);
        expect(lease.tenants.find(({ isPrimary }) => isPrimary)?.tenantId).toBe(thomas.id);
      }));

    it('keeps what was signed, under the entry that signed it', () =>
      rolledBack(prisma, async (client) => {
        const h = await twice(client);
        const { organizationId, tom, account, owner } = h;
        await client.user.update({
          where: { id: account.id },
          data: { passwordHash: 'scrypt$old' },
        });
        const thomas = await h.entry('Thomas Tenant', 'scrypt$hash');
        const { leaseId } = await createDraft(client, h);
        await sendLeaseForSignature(organizationId, leaseId, client);
        await h.sign(leaseId, await h.session(account, tom.id));
        await h.sign(leaseId, await h.session(owner));
        const signed = await h.stands(leaseId);
        expect(signed.status).toBe('SIGNED');
        expect(await mergeChoices(organizationId, tom.id, client)).toMatchObject({
          others: [{ id: thomas.id, signsAnew: false }],
        });

        // Thomas was chosen, and it is Tom who signed: he stays underneath, and goes by Thomas now.
        expect(await h.merge(tom.id, thomas.id)).toEqual({ saved: true, tenantId: tom.id });
        const after = await client.tenant.findUniqueOrThrow({
          where: { id: tom.id },
          include: { user: true },
        });
        expect(after).toMatchObject({
          ...{ name: 'Thomas Tenant', email: thomas.email, userId: thomas.user.id },
        });
        expect(await h.stands(leaseId)).toEqual(signed);
        // The account it was signed with is on record, and opens nothing any more.
        expect(await client.user.findUniqueOrThrow({ where: { id: account.id } })).toMatchObject({
          ...{ name: 'Tom Tenant', passwordHash: null },
        });
        expect(await tenantLogin(organizationId, tom.id, { client })).toMatchObject({
          ...{ state: 'active', email: thomas.email, signing: false },
        });
        // They read what they signed with the login they have now.
        const session = await h.session(thomas.user, tom.id);
        expect(await readSigningAgreement(session, leaseId, client)).toMatchObject({
          status: 'SIGNED',
        });
        expect(await namedIn(client, thomas.id)).toEqual([]);

        // Merged the other way around, the same one stays.
        const kim = await h.entry('Kim Lee');
        expect(await h.merge(kim.id, tom.id)).toEqual({ saved: true, tenantId: tom.id });
        expect(await h.stands(leaseId)).toEqual(signed);
      }));

    it('leaves a lease signed that both are on', () =>
      rolledBack(prisma, async (client) => {
        const h = await twice(client);
        const { organizationId, tom, account, owner } = h;
        const { leaseId } = await createDraft(client, h);
        await sendLeaseForSignature(organizationId, leaseId, client);
        await h.sign(leaseId, await h.session(account, tom.id));
        await h.sign(leaseId, await h.session(owner));
        // Added since, as agreed in writing.
        const thomas = await h.entry('Thomas Tenant');
        await keepSignatures(client, true);
        await client.leaseTenant.create({
          data: { organizationId, leaseId, tenantId: thomas.id },
        });
        await keepSignatures(client, false);
        expect((await h.stands(leaseId)).status).toBe('SIGNED');

        expect(await h.merge(thomas.id, tom.id)).toEqual({ saved: true, tenantId: tom.id });
        const { status, lease } = await h.stands(leaseId);
        expect([status, lease.eSignStatus]).toEqual(['SIGNED', 'SIGNED']);
        expect(lease.tenants.map(({ tenantId }) => tenantId)).toEqual([tom.id]);
      }));

    it('has to sign again what waits under another name', () =>
      rolledBack(prisma, async (client) => {
        const h = await twice(client);
        const { organizationId, tom, account } = h;
        const { leaseId } = await createDraft(client, h);
        await sendLeaseForSignature(organizationId, leaseId, client);
        // Somebody who changes nothing about how they are called.
        const same = await client.tenant.create({
          data: { organizationId, name: 'Tom Tenant', email: account.email, phone: '5125550147' },
        });
        /** What the question says about it. */
        const anew = async (id: string) =>
          (await mergeChoices(organizationId, tom.id, client))!.others.find((one) => one.id === id)!
            .signsAnew;
        expect(await anew(same.id)).toBe(false);
        expect(await h.merge(tom.id, same.id)).toEqual({ saved: true, tenantId: tom.id });
        expect((await h.stands(leaseId)).status).toBe('SENT');
        await h.sign(leaseId, await h.session(account, tom.id));
        expect((await h.stands(leaseId)).status).toBe('PARTIALLY_SIGNED');

        const [thomas, kim] = [await h.entry('Thomas Tenant'), await h.entry('Kim Lee')];
        /** Something waits for their signature. */
        const signing = async (id: string) =>
          (await tenantLogin(organizationId, id, { client }))!.signing;
        expect([await signing(tom.id), await signing(kim.id)]).toEqual([true, false]);
        expect([await anew(thomas.id), await anew(kim.id)]).toEqual([true, true]);
        expect(await h.merge(tom.id, thomas.id)).toEqual({ saved: true, tenantId: tom.id });
        const { status, lease } = await h.stands(leaseId);
        expect([status, lease.eSignStatus]).toEqual(['NOT_SENT', 'NOT_SENT']);
        expect(await signing(tom.id)).toBe(false);
        await sendLeaseForSignature(organizationId, leaseId, client);
        expect((await h.stands(leaseId)).status).toBe('SENT');
        // Nothing waits for a lease that is over.
        expect([await anew(kim.id), await signing(tom.id)]).toEqual([true, true]);
        await client.lease.update({ where: { id: leaseId }, data: { status: 'TERMINATED' } });
        expect([await anew(kim.id), await signing(tom.id)]).toEqual([false, false]);
      }));

    it('is not made of two who were both sent a lease', () =>
      rolledBack(prisma, async (client) => {
        const h = await twice(client);
        const thomas = await h.entry('Thomas Tenant');
        for (const [unit, tenants] of [
          [h.unit, h.tom],
          [h.otherUnit, thomas],
        ] as const) {
          const { leaseId } = await createDraft(client, { ...h, unit, tenant: tenants });
          await sendLeaseForSignature(h.organizationId, leaseId, client);
        }
        const all = {
          where: { organizationId: h.organizationId },
          orderBy: { id: 'asc' },
        } as const;
        const before = await client.tenant.findMany(all);
        const problems = { into: 'Both were sent a lease to sign, so both stay on record.' };
        expect(await h.merge(h.tom.id, thomas.id)).toEqual({ problems });
        expect(await h.merge(thomas.id, h.tom.id)).toEqual({ problems });
        expect(await client.tenant.findMany(all)).toEqual(before);
      }));
  });

  describe('signing in', () => {
    /** Alex, entered twice, with the logins that a test asks for: one in use, an invite, or none. */
    type Kind = 'login' | 'invite' | null;
    const check = (
      name: string,
      [mine, theirs]: [Kind, Kind],
      run: (
        h: Office & {
          /** Of the entry that is chosen, and of the one that goes. */
          chosen: { id: string; userId: string | null; email: string };
          going: { id: string; userId: string | null; email: string };
          account: (id: string | null) => Promise<User | null>;
        },
      ) => Promise<void>,
    ) =>
      it(name, () =>
        test(async (h) => {
          const entry = async (email: string, kind: Kind) => {
            const id = await h.tenant('Alex Rivera');
            const passwordHash = kind === 'login' ? 'scrypt$hash' : null;
            const user = kind && (await h.user('Alex', 'TENANT', { email, passwordHash }));
            const userId = user ? user.id : null;
            await h.change(id, { email, userId });
            return { id, userId, email };
          };
          const [chosen, going] = [
            await entry(`new-${randomUUID()}@example.test`, mine),
            await entry(`old-${randomUUID()}@example.test`, theirs),
          ];
          const account = async (id: string | null) =>
            id ? h.client.user.findUnique({ where: { id } }) : null;
          await run({ ...h, chosen, going, account });
        }),
      );

    check('goes on as the chosen one does', ['login', 'login'], async (h) => {
      const { chosen, going, merge, read, account } = h;
      const before = await account(chosen.userId);
      expect(await merge(going.id, chosen.id)).toEqual({ saved: true, tenantId: chosen.id });
      expect((await read(chosen.id)).user).toEqual({ ...before, name: 'Alex Rivera' });
      expect(await account(going.userId)).toBeNull();
    });

    check('goes on with the only login there is', [null, 'login'], async (h) => {
      const { chosen, going, merge, read, account } = h;
      const before = (await account(going.userId))!;
      expect(await merge(going.id, chosen.id)).toMatchObject({ saved: true });
      const after = await read(chosen.id);
      expect(after).toMatchObject({ email: chosen.email, user: { email: going.email } });
      // They stay signed in, and are the one that is left.
      const signedIn = {
        ...{ subjectId: before.id, organizationId: h.organizationId, role: 'TENANT' as const },
        ...{ authVersion: before.updatedAt.getTime(), email: going.email, name: 'Alex' },
        ...{ issuedAt: 1, expiresAt: 2 },
      };
      const now = hydrateCurrentSession(signedIn, { ...after.user!, tenant: { id: after.id } });
      expect(now).toMatchObject({ tenantId: chosen.id, name: 'Alex Rivera' });
    });

    check('goes on with the one in use, not with an invite', ['invite', 'login'], async (h) => {
      const { chosen, going, merge, read, account } = h;
      expect(await merge(going.id, chosen.id)).toMatchObject({ saved: true });
      expect((await read(chosen.id)).user).toMatchObject({ id: going.userId, email: going.email });
      expect(await account(chosen.userId)).toBeNull();
    });

    check('has an invite at the email that stays', [null, 'invite'], async (h) => {
      const { chosen, going, merge, read, account } = h;
      const before = (await account(going.userId))!;
      expect(await merge(going.id, chosen.id)).toMatchObject({ saved: true });
      const after = (await read(chosen.id)).user!;
      expect(after).toMatchObject({ id: going.userId, email: chosen.email, passwordHash: null });
      // The link went to the other address, and works no more.
      expect(after.updatedAt.getTime()).toBeGreaterThan(before.updatedAt.getTime());
    });

    check('has none where neither had one', [null, null], async (h) => {
      const { chosen, going, merge, read } = h;
      expect(await merge(going.id, chosen.id)).toMatchObject({ saved: true });
      expect((await read(chosen.id)).userId).toBeNull();
    });

    check('keeps what they wrote on a repair', ['login', 'login'], async (h) => {
      const { client, organizationId, chosen, going, merge, account } = h;
      const { id: unitId, propertyId } = await client.unit.findFirstOrThrow({
        where: { organizationId },
      });
      const { id: maintenanceRequestId } = await client.maintenanceRequest.create({
        data: { organizationId, propertyId, unitId, title: 'Leak' },
      });
      const event = await client.maintenanceEvent.create({
        data: { organizationId, maintenanceRequestId, kind: 'COMMENT', actorId: going.userId },
      });
      expect(await merge(going.id, chosen.id)).toMatchObject({ saved: true });
      expect(
        await client.maintenanceEvent.findUniqueOrThrow({ where: { id: event.id } }),
      ).toMatchObject({ actorId: chosen.userId });
      expect(await account(going.userId)).toBeNull();
    });

    check('is not written to again once they said no', ['login', 'login'], async (h) => {
      const { client, chosen, going, merge, read, account } = h;
      const before = (await account(chosen.userId))!;
      await client.user.update({
        where: { id: going.userId! },
        data: { emailNotificationsEnabled: false },
      });
      await h.change(chosen.id, { phone: '(512) 555-0147', smsRemindersEnabled: false });
      await h.change(going.id, {
        ...{ phone: '(512) 555-0199', smsRemindersEnabled: true, emailRemindersEnabled: false },
      });
      expect(await merge(going.id, chosen.id)).toMatchObject({ saved: true });
      expect(await read(chosen.id)).toMatchObject({
        ...{ emailRemindersEnabled: false, smsRemindersEnabled: false, phone: '(512) 555-0147' },
        // Not signed out by it.
        user: { emailNotificationsEnabled: false, updatedAt: before.updatedAt },
      });
    });

    check('gets texts on the number they agreed for', [null, null], async (h) => {
      const { chosen, going, merge, read } = h;
      await h.change(chosen.id, { smsRemindersEnabled: false });
      await h.change(going.id, { phone: '(512) 555-0199', smsRemindersEnabled: true });
      expect(await merge(going.id, chosen.id)).toMatchObject({ saved: true });
      expect(await read(chosen.id)).toMatchObject({
        ...{ phone: '(512) 555-0199', smsRemindersEnabled: true, emailRemindersEnabled: true },
      });
    });
  });

  describe('autopay', () => {
    /** One home with a lease that both entries of Alex are on. */
    const check = (
      name: string,
      run: (
        h: Awaited<ReturnType<typeof autopayLandlord>> & {
          client: PrismaClient;
          /** The lease that both are on. */
          both: { id: string; unitId: string };
          chosen: string;
          going: string;
          merge: (money?: boolean) => ReturnType<typeof mergeTenant>;
          left: () => Promise<
            Prisma.AutopayGetPayload<{ include: { runs: { include: { payment: true } } } }>[]
          >;
        },
      ) => Promise<void>,
    ) =>
      it(name, () =>
        rolledBack(prisma, async (client) => {
          const h = await autopayLandlord(client);
          const { organizationId } = h;
          const both = await h.lease();
          const [chosen, going] = [both.tenantId, await h.tenant('A. Rivera')];
          await client.leaseTenant.create({
            data: { organizationId, leaseId: both.id, tenantId: going },
          });
          const merge = (money = true) =>
            mergeTenant({ organizationId, name: by }, going, chosen, { client, now: due, money });
          const left = () =>
            client.autopay.findMany({
              where: { organizationId },
              orderBy: { unitId: 'asc' },
              include: { runs: { orderBy: { dueDate: 'asc' }, include: { payment: true } } },
            });
          await run({ ...h, client, both, chosen, going, merge, left });
        }),
      );

    check('goes on for every home', async ({ lease, autopay, chosen, going, merge, left }) => {
      const [one, two] = [await lease({ tenantId: chosen }), await lease({ tenantId: going })];
      const ids = [await autopay(one), await autopay(two)];
      expect(await merge()).toMatchObject({ saved: true });
      const all = await left();
      expect(all.map(({ id }) => id).sort()).toEqual(ids.toSorted());
      expect(all.map(({ tenantId }) => tenantId)).toEqual([chosen, chosen]);
    });

    check('is not on twice for one home', async (h) => {
      const { client, organizationId, both, chosen, going, autopay, merge, left } = h;
      await autopay({ unitId: both.unitId, tenantId: chosen });
      await autopay({ unitId: both.unitId, tenantId: going });
      const before = await left();
      expect(await merge()).toEqual({
        problems: { into: 'Both have autopay on for Maple Court 101. Turn one off first.' },
      });
      // Whoever doesn't keep the books isn't told why.
      expect(await merge(false)).toEqual({
        problems: { into: 'Only a manager can merge these two.' },
      });
      expect(await left()).toEqual(before);
      expect(await client.tenant.count({ where: { organizationId } })).toBe(2);
    });

    check('goes on where it is on, with all it has paid', async (h) => {
      const { client, organizationId, both, chosen, going, autopay, merge, left } = h;
      // The chosen entry turned its own off long ago.
      const off = await autopay(
        { unitId: both.unitId, tenantId: chosen },
        { stoppedAt: at('12-10T18:00') },
      );
      const on = await autopay({ unitId: both.unitId, tenantId: going });
      const run = async (autopayId: string, day: string, paid?: string) => {
        const { paymentMethodId } = await client.autopay.findUniqueOrThrow({
          where: { id: autopayId },
        });
        const { id } = await client.autopayRun.create({
          data: {
            ...{ organizationId, autopayId, leaseId: both.id, dueDate: d(day), paymentMethodId },
            ...{ amount: '1850.00', status: paid ? 'DONE' : 'NOTHING' },
          },
        });
        if (paid) {
          const payment = await h.pay(both.id, paid, day);
          await client.payment.update({
            where: { id: payment.id },
            data: { autopayRunId: id },
          });
        }
        return id;
      };
      const alone = await run(off, '2026-10-01', '1.00');
      // Both had one for November: only the other's paid something.
      await run(on, '2026-11-01');
      const paid = await run(off, '2026-11-01', '2.00');
      // Both paid in December, each a part.
      const kept = await run(on, '2026-12-01', '3.00');
      await run(off, '2026-12-01', '4.00');
      // Neither paid.
      const nothing = await run(on, '2027-01-01');
      await run(off, '2027-01-01');

      expect(await merge()).toMatchObject({ saved: true });
      const [autopays, others] = [await left(), await client.payment.count()];
      expect(others).toBeGreaterThan(0);
      expect(autopays).toMatchObject([{ id: on, tenantId: chosen, stoppedAt: null }]);
      expect(
        autopays[0].runs.map((one) => [one.id, one.payment && Number(one.payment.amount)]),
      ).toEqual([
        [alone, 1],
        [paid, 2],
        [kept, 3],
        [nothing, null],
      ]);
      // What the other paid in December is on the ledger as before, only without its turn.
      const fourth = await client.payment.findFirstOrThrow({
        where: { leaseId: both.id, amount: '4.00' },
      });
      expect(fourth).toMatchObject({ status: 'SUCCEEDED', autopayRunId: null });
    });

    check('stays as the chosen entry has it where both are off', async (h) => {
      const { both, chosen, going, autopay, merge, left } = h;
      const stoppedAt = at('12-10T18:00');
      const mine = await autopay({ unitId: both.unitId, tenantId: chosen }, { stoppedAt });
      await autopay({ unitId: both.unitId, tenantId: going }, { stoppedAt });
      expect(await merge()).toMatchObject({ saved: true });
      expect(await left()).toMatchObject([{ id: mine, tenantId: chosen }]);
    });

    check('stays on for the chosen entry', async (h) => {
      const { both, chosen, going, autopay, merge, left } = h;
      const mine = await autopay({ unitId: both.unitId, tenantId: chosen });
      await autopay({ unitId: both.unitId, tenantId: going }, { stoppedAt: at('12-10T18:00') });
      expect(await merge()).toMatchObject({ saved: true });
      expect(await left()).toMatchObject([{ id: mine, tenantId: chosen, stoppedAt: null }]);
    });
  });

  describe('messages', () => {
    /** Alex, and the entry of him that goes. Both have a login. */
    const check = (
      name: string,
      run: (h: Office & { twin: Awaited<ReturnType<Office['resident']>> }) => Promise<void>,
    ) =>
      it(name, () =>
        test(async (h) => {
          const twin = await h.resident('A. Rivera');
          await h.lives([twin], '2026-09-01');
          await run({ ...h, twin });
        }),
      );
    const talks = async ({ client, organizationId }: Office) =>
      client.conversation.findMany({
        where: { organizationId },
        orderBy: { members: 'asc' },
        include: {
          tenants: { orderBy: { tenantId: 'asc' } },
          readers: { orderBy: { userId: 'asc' } },
          messages: { orderBy: { number: 'asc' }, include: { message: true } },
        },
      });

    check('go on under the name that stays', async (h) => {
      const { jordan, alex, kim, twin, write, merge, thread } = h;
      await h.lives([kim, twin], '2026-11-01');
      await write(jordan, [twin], 'Welcome', 1);
      await write(twin, [twin], 'Thank you', 2);
      await write(kim, [kim, twin], 'Party on Friday', 3);
      const before = await talks(h);
      expect(await merge(twin.id, alex.id)).toMatchObject({ saved: true });
      const after = await talks(h);
      expect(after.map(({ id }) => id).sort()).toEqual(before.map(({ id }) => id).sort());
      expect(after.map(({ members }) => members).sort()).toEqual(
        [h.members(alex), h.members(alex, kim)].sort(),
      );
      expect((await thread(alex, alex))!.messages).toMatchObject([
        { number: 1, text: 'Welcome', mine: false },
        { number: 2, text: 'Thank you', mine: true },
      ]);
      expect((await thread(alex, alex, kim))!.messages).toMatchObject([
        { number: 1, text: 'Party on Friday', mine: false },
      ]);
      expect(await namedIn(h.client, twin.id)).toEqual([]);
    });

    check('of two conversations are one, in the order they were written', async (h) => {
      const { client, jordan, alex, dana, twin, write, merge } = h;
      const casey = await h.manager('Casey Rivera');
      await write(jordan, [alex], 'One', 1);
      await write(jordan, [twin], 'Two', 2);
      await write(alex, [alex], 'Three', 3);
      await write(twin, [twin], 'Four', 4);
      await write(jordan, [alex], 'Five', 5);
      await write(jordan, { building: h.propertyId }, 'Water off on Monday', 6);
      await write(dana, [dana], 'Somebody else', 7);
      // Jordan has read all of one, and the other up to his own last word there.
      await markSeen(jordan, h.members(alex), 4, client);
      // Casey has read up to the second of one, and keeps the other for later.
      await markSeen(casey, h.members(alex), 2, client);
      await keepUnread(casey, h.members(twin), client);
      // Alex has looked at everything with one login, and at nothing new with the other.
      await markSeen(alex, h.members(alex), 4, client);
      const others = (await talks(h)).filter(({ members }) => members === h.members(dana));

      expect(await merge(twin.id, alex.id)).toMatchObject({ saved: true });
      const all = await talks(h);
      expect(all.filter(({ members }) => members === h.members(dana))).toEqual(others);
      const one = all.find(({ members }) => members === h.members(alex))!;
      expect(all.filter(({ members }) => members.includes(alex.id))).toEqual([one]);
      expect(one.messages.map(({ number, message }) => [number, message.text])).toEqual([
        [1, 'One'],
        [2, 'Two'],
        [3, 'Three'],
        [4, 'Four'],
        [5, 'Five'],
        [6, 'Water off on Monday'],
      ]);
      // The last that a tenant asked, that they were answered, and that was about them alone.
      expect(one).toMatchObject({ count: 6, asked: 4, answered: 5, lastAt: h.after(5) });
      // What went to everybody was seen with one of the two.
      expect(one.tenants).toMatchObject([{ tenantId: alex.id, seen: 6 }]);
      const reader = (who: { id: string }) => one.readers.find(({ userId }) => userId === who.id);
      // “Four” is the first that Jordan hasn't seen, “Two” the first of Casey.
      expect(reader(jordan)).toMatchObject({ seen: 3, unread: false });
      expect(reader(casey)).toMatchObject({ seen: 1, unread: true });
      expect(await namedIn(client, twin.id)).toEqual([]);

      // It goes on from there.
      await write(alex, [alex], 'Seven', 8);
      expect((await talks(h)).find(({ id }) => id === one.id)).toMatchObject({
        count: 7,
        asked: 7,
      });
    });

    check('that both read are read', async (h) => {
      const { client, jordan, alex, twin, write, merge } = h;
      await write(jordan, [alex], 'One', 1);
      await write(jordan, [twin], 'Two', 2);
      await markSeen(alex, h.members(alex), 1, client);
      await markSeen(twin, h.members(twin), 1, client);
      expect(await merge(twin.id, alex.id)).toMatchObject({ saved: true });
      const [one] = await talks(h);
      expect(one.tenants).toMatchObject([{ tenantId: alex.id, seen: 2 }]);
      expect(one.readers).toMatchObject([{ userId: jordan.id, seen: 2 }]);
      expect(one).toMatchObject({ asked: 0, answered: 2 });
    });

    check('to a whole building only stay out of the list', async (h) => {
      const { jordan, alex, twin, write, merge } = h;
      await write(jordan, { building: h.propertyId }, 'Water off on Monday', 1);
      await write(jordan, { building: h.propertyId }, 'Water is back', 2);
      expect(await merge(twin.id, alex.id)).toMatchObject({ saved: true });
      const one = (await talks(h)).find(({ members }) => members === h.members(alex))!;
      expect(one).toMatchObject({ count: 2, asked: 0, answered: 0, lastAt: null });
      expect(one.messages.map(({ message }) => message.text)).toEqual([
        'Water off on Monday',
        'Water is back',
      ]);
    });

    check('that they wrote as two are theirs', async (h) => {
      const { client, jordan, alex, twin, write, merge, thread } = h;
      const shared = await h.lives([alex, twin], '2027-09-01', { status: 'DRAFT' });
      expect(shared.id).toBeDefined();
      const send = (from: typeof jordan, text: string, minutes: number) =>
        sendMessage(
          from,
          { to: { members: h.members(alex, twin) }, text, files: [], key: randomUUID() },
          { client, storage: h.storage, now: h.after(minutes) },
        );
      await client.lease.update({
        where: { id: shared.id },
        data: { status: 'ACTIVE', startDate: d('2027-09-01') },
      });
      await send(jordan, 'Both of you', 1);
      await client.conversationTenant.updateMany({
        where: { tenantId: alex.id },
        data: { seen: 1 },
      });
      expect(await merge(twin.id, alex.id)).toMatchObject({ saved: true });
      const [one] = await talks(h);
      expect(one).toMatchObject({ members: h.members(alex), count: 1 });
      expect(one.tenants).toMatchObject([{ tenantId: alex.id, seen: 1 }]);
      expect((await thread(alex, alex))!.messages).toHaveLength(1);
      await write(alex, [alex], 'Thanks', 2);
      expect(await namedIn(client, twin.id)).toEqual([]);
    });

    check('are not emailed again', async (h) => {
      const { client, organizationId, jordan, alex, twin, write, merge } = h;
      const send = vi.fn(async () => ({ status: 'ACCEPTED' as const }));
      const channel: OpenChannel = {
        ...{ mode: 'live', origin: 'https://rent.example.test' },
        transport: { name: 'smtp', send } as unknown as OpenChannel['transport'],
      };
      const round = async (minutes: number) => {
        send.mockClear();
        await sendMessageMails(organizationId, channel, { client, now: h.after(minutes) });
        return (send.mock.calls as unknown as [{ recipient: string; text: string }][]).map(
          ([mail]) => mail.recipient,
        );
      };
      await write(jordan, [twin], 'One', 1);
      await write(jordan, [alex], 'Two', 2);
      expect((await round(10)).sort()).toEqual([alex.email, twin.email].sort());
      await write(jordan, [twin], 'Three', 11);
      expect(await round(20)).toEqual([twin.email]);
      const keys = () =>
        client.emailDelivery.findMany({
          where: { organizationId, eventKey: { startsWith: 'message:' } },
          orderBy: { id: 'asc' },
          select: { id: true, eventKey: true, recipient: true },
        });
      const before = await keys();
      // The address of the one who goes is the one that stays with them.
      await h.change(alex.id, { email: null });
      expect(await merge(twin.id, alex.id)).toMatchObject({ saved: true });
      const [one] = await talks(h);
      expect(one.messages.map(({ message }) => message.text)).toEqual(['One', 'Two', 'Three']);
      expect(await keys()).toEqual(
        before.map((mail) => ({
          ...mail,
          // “One” was the first of its own conversation, and “Three” its second.
          eventKey: `message:${one.id}:${mail.recipient === alex.email ? 2 : mail.eventKey.endsWith(':1') ? 1 : 3}`,
        })),
      );
      expect(await round(30)).toEqual([]);
      await write(jordan, [alex], 'Four', 31);
      expect(await round(40)).toHaveLength(1);
    });

    check('to everybody can have gone to one address twice', async (h) => {
      const { client, organizationId, jordan, alex, twin, merge } = h;
      await h.write(jordan, { building: h.propertyId }, 'Water off on Monday', 1);
      const told = await client.conversation.findMany({
        where: { organizationId, tenants: { some: { tenantId: { in: [alex.id, twin.id] } } } },
        orderBy: { id: 'asc' },
      });
      expect(told).toHaveLength(2);
      for (const { id } of told)
        await client.emailDelivery.create({
          data: {
            ...{ organizationId, eventKey: `message:${id}:1`, kind: 'MESSAGE' },
            ...{ recipient: alex.email, subject: 'Water', body: 'Off', status: 'ACCEPTED' },
          },
        });
      expect(await merge(twin.id, alex.id)).toMatchObject({ saved: true });
      const one = (await talks(h)).find(({ members }) => members === h.members(alex))!;
      const mails = await client.emailDelivery.findMany({
        where: { organizationId },
        orderBy: { eventKey: 'asc' },
      });
      expect(mails.map(({ eventKey }) => eventKey)).toEqual([
        `message:${one.id}:1`,
        `message:${one.id}:1:${mails[1].id}`,
      ]);
    });
  });

  it('is offered every other tenant, whoever seems to be the same first', () =>
    test(async (h) => {
      const { client, organizationId, alex, dana, kim, tenant } = h;
      const [one, two, three] = [
        await tenant('alex  RIVERA'),
        await tenant('Al'),
        await tenant('Lex'),
      ];
      await h.change(two, { email: alex.email.toUpperCase() });
      await h.change(alex.id, { phone: '(512) 555-0147' });
      await h.change(three, { phone: '+1 512 555 0147' });
      await h.change(kim.id, { userId: null });
      const found = (await mergeChoices(organizationId, alex.id, client))!;
      expect(found.login).toBe(alex.email);
      expect(found.others.map(({ id, same }) => [id, same])).toEqual([
        [two, true],
        [one, true],
        [dana.id, false],
        [kim.id, false],
        [three, true],
      ]);
      const others = new Map(found.others.map((one) => [one.id, one]));
      expect(others.get(dana.id)).toEqual({
        ...{ id: dana.id, name: 'Dana Das', email: dana.email, phone: null, login: dana.email },
        ...{ home: await h.homeOf(h.shared.unitId), same: false, signsAnew: false },
      });
      expect(others.get(kim.id)).toMatchObject({ login: null });
      // Whoever lives nowhere has no home to be told apart by.
      expect(others.get(one)).toMatchObject({ home: null, login: null });
      // They have moved since, and out of there by now.
      const next = await h.lives([dana], '2027-01-01');
      const stay = { leaseId: next.id, tenantId: dana.id };
      await client.leaseTenant.deleteMany({ where: stay });
      await client.formerTenant.create({
        data: { organizationId, ...stay, leftOn: d('2027-02-01') },
      });
      const later = (await mergeChoices(organizationId, alex.id, client))!.others;
      expect(later.find((one) => one.id === dana.id)!.home).toBe(await h.homeOf(next.unitId));
      // An invite that nobody has used is no login.
      await client.user.updateMany({
        where: { tenant: { id: dana.id } },
        data: { passwordHash: null },
      });
      const last = (await mergeChoices(organizationId, alex.id, client))!.others;
      expect(last.find((one) => one.id === dana.id)!.login).toBeNull();
      const theirs = await office(client);
      expect(await mergeChoices(theirs.organizationId, alex.id, client)).toBeNull();
    }));

  it('loses no message that is sent while its conversation becomes part of another', async () => {
    const h = await office(prisma);
    const { organizationId, jordan, alex } = h;
    try {
      const twin = await h.resident('A. Rivera');
      await h.lives([twin], '2026-09-01');
      await h.write(jordan, [twin], 'One', 1);
      await h.write(jordan, [alex], 'Two', 2);
      const pair = { goes: twin.id, stays: alex.id };
      const send = () =>
        sendMessage(
          jordan,
          { to: { members: h.members(twin) }, text: 'Three', files: [], key: randomUUID() },
          { client: other, storage: h.storage, now: h.after(3) },
        );
      const sent = whileOpen(
        prisma,
        (tx) => lockTalks(tx, organizationId, [twin.id, alex.id]),
        send,
        (tx) => mergeTalks(tx, organizationId, pair),
      );
      // It is refused, and so stays in the box it was typed in.
      await expect(sent).rejects.toMatchObject({ message: 'This is gone. Reload the page.' });
      expect(await prisma.message.count({ where: { organizationId } })).toBe(2);
      expect(await prisma.conversation.findMany({ where: { organizationId } })).toMatchObject([
        { members: h.members(alex), count: 2 },
      ]);
    } finally {
      await prisma.organization.delete({ where: { id: organizationId } });
    }
  }, 30_000);

  it('gets what is written about the other at that very moment', async () => {
    const h = await office(prisma);
    const { organizationId, alex, kim } = h;
    try {
      const from = await h.tenant('A. Rivera');
      const { id: leaseId } = await h.lives([kim], '2027-01-01', {
        ...{ status: 'DRAFT', eSignStatus: 'NOT_SENT' },
      });
      const merging = () =>
        mergeTenant({ organizationId, name: by }, from, alex.id, {
          ...{ client: other, now, money: true },
        });
      const answer = await whileOpen(
        prisma,
        async (tx) => {
          const their = { organizationId, tenantId: from };
          await tx.leaseTenant.create({ data: { ...their, leaseId } });
          await tx.tenantNote.create({ data: { ...their, authorName: 'Casey', body: 'Late' } });
        },
        merging,
      );
      expect(answer).toEqual({ saved: true, tenantId: alex.id });
      const after = await h.read(alex.id);
      expect(after.leases.map((one) => one.leaseId)).toContain(leaseId);
      expect(after.notes.map(({ body }) => body).sort()).toEqual(['Late', 'Merged with A. Rivera']);
      expect(await namedIn(prisma, from)).toEqual([]);
      // Whoever asks for it once more is told.
      expect(await merging()).toEqual({ problems: {}, message: 'This tenant was deleted.' });
    } finally {
      await prisma.organization.delete({ where: { id: organizationId } });
    }
  }, 30_000);

  it('waits for whatever is being changed about either', async () => {
    const h = await office(prisma);
    const { organizationId, jordan, alex, kim } = h;
    const merging = (from: string) => () =>
      mergeTenant({ organizationId, name: by }, from, alex.id, {
        ...{ client: other, now, money: true },
      });
    const done = { saved: true, tenantId: alex.id };
    try {
      // How they can be reached.
      const first = await h.tenant('A. Rivera');
      const renamed = await whileOpen(
        prisma,
        (tx) => lockTenantContacts(tx, organizationId),
        merging(first),
        (tx) => tx.tenant.update({ where: { id: first }, data: { name: 'Al Rivera' } }),
      );
      expect(renamed).toEqual(done);
      expect((await h.read(alex.id)).notes.at(-1)!.body).toBe('Merged with Al Rivera');

      // The day they left.
      const second = await h.tenant('A. Rivera');
      const { id: leaseId } = await h.lives([kim], '2024-01-01', { status: 'ENDED' });
      const left = { leaseId, tenantId: second };
      await prisma.formerTenant.create({
        data: { organizationId, ...left, leftOn: d('2024-06-30') },
      });
      const corrected = await whileOpen(
        prisma,
        async (tx) => {
          await tx.$queryRaw`SELECT 1 FROM "Lease" WHERE id = ${leaseId} FOR UPDATE`;
          await tx.formerTenant.update({
            where: { leaseId_tenantId: left },
            data: { leftOn: d('2024-07-31') },
          });
        },
        merging(second),
      );
      expect(corrected).toEqual(done);
      expect((await h.read(alex.id)).formerLeases).toMatchObject([
        { leaseId, leftOn: d('2024-07-31') },
      ]);

      // What is being written to them.
      const twin = await h.resident('A. Rivera');
      await h.lives([twin], '2026-09-01');
      await h.write(jordan, [twin], 'One', 1);
      await h.write(jordan, [alex], 'Two', 2);
      const written = await whileOpen(
        prisma,
        (tx) =>
          sendMessage(
            jordan,
            { to: { members: h.members(twin) }, text: 'Three', files: [], key: randomUUID() },
            { client: inside(tx), storage: h.storage, now: h.after(3) },
          ),
        merging(twin.id),
      );
      expect(written).toEqual(done);
      const talks = await prisma.conversation.findMany({
        where: { organizationId },
        include: { messages: { orderBy: { number: 'asc' }, include: { message: true } } },
      });
      expect(talks.map(({ messages }) => messages.map(({ message }) => message.text))).toEqual([
        ['One', 'Two', 'Three'],
      ]);
    } finally {
      await prisma.organization.delete({ where: { id: organizationId } });
    }
  }, 60_000);
});
