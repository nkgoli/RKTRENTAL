import { randomUUID } from 'node:crypto';
import type { Prisma, PrismaClient } from '@prisma/client';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { tenantLogin } from '@/lib/auth/accounts';
import { connect } from '@/lib/db/connect';
import { sendLeaseForSignature } from '@/lib/esign/service';
import { setReminders } from '@/lib/notifications/preference';
import { MockPaymentsProvider } from '@/lib/providers/mock';
import { turnOffLogin } from '@/lib/tenants/login';
import { deleteTenant, loadTenantRemoval } from '@/lib/tenants/removal';
import { addTenantNote, changeTenantNote, deleteTenantNote } from '@/lib/tenants/service';
import { agreed, at, autopayLandlord, due } from './autopay-landlord';
import { createDraft, createHome } from './home';
import { d, savedMethod } from './landlord';
import { messageLandlord } from './message-landlord';
import { rolledBack } from './rolled-back';
import { signing } from './signing';
import { whileOpen } from './while-open';

/** What a landlord can put right about a tenant: their login, notes and reminders, or that they exist. */

async function office(client: PrismaClient) {
  const landlord = await autopayLandlord(client);
  const { organizationId } = landlord;
  const provider = new MockPaymentsProvider();
  const forgotten = vi.spyOn(provider, 'removeMethod');
  const login = async (tenantId: string, passwordHash: string | null = 'scrypt$hash') => {
    const email = `${randomUUID()}@example.test`;
    const { id } = await client.user.create({
      data: { organizationId, role: 'TENANT', name: 'Alex Rivera', email, passwordHash },
    });
    await client.tenant.update({ where: { id: tenantId }, data: { userId: id, email } });
    return id;
  };
  const removal = (tenantId: string, money = true) =>
    loadTenantRemoval(organizationId, tenantId, { client, money });
  return {
    ...landlord,
    ...{ client, provider, forgotten, login, removal },
    editor: { organizationId, name: 'Jordan Mills' },
    note: (tenantId: string, body: string) =>
      addTenantNote(organizationId, tenantId, 'Jordan Mills', body, client),
    remove: (tenantId: string, named: string[], money = true) =>
      deleteTenant(organizationId, tenantId, named, { client, money, provider }),
    read: (id: string) => client.tenant.findUnique({ where: { id } }),
  };
}
type Office = Awaited<ReturnType<typeof office>>;

describe.skipIf(process.env.RUN_DB_INTEGRATION !== '1')('tenants by hand (PostgreSQL)', () => {
  const [prisma, other] = [connect(), connect()];
  afterAll(() => Promise.all([prisma.$disconnect(), other.$disconnect()]));
  const test = (run: (h: Office) => Promise<void>) =>
    rolledBack(prisma, async (client) => run(await office(client)));

  describe('a login that is turned off', () => {
    it('stops what they pay by themselves, and says so', () =>
      test(async ({ client, editor, tenant, lease, autopay, login, said }) => {
        const tenantId = await tenant();
        const [first, second, third] = [
          await lease({ tenantId }),
          await lease({ tenantId }),
          await lease({ tenantId }),
        ];
        const beside = await lease();
        await login(tenantId);
        const [one, two] = [await autopay(first), await autopay(second)];
        const before = await autopay(third, { stoppedAt: agreed });
        const theirs = await autopay(beside);
        const answer = await turnOffLogin(editor, tenantId, { client, now: due });
        expect(answer!.autopays.toSorted()).toEqual([one, two].toSorted());
        const read = async (id: string) => {
          const autopay = await client.autopay.findUniqueOrThrow({ where: { id } });
          return [autopay.stoppedAt, autopay.stoppedByOffice];
        };
        expect([await read(one), await read(two)]).toEqual([
          [due, true],
          [due, true],
        ]);
        expect([await read(before), await read(theirs)]).toEqual([
          [agreed, false],
          [null, false],
        ]);
        expect([await said(first.id), await said(second.id), await said(third.id)]).toEqual([
          ['Autopay of Alex Rivera turned off'],
          ['Autopay of Alex Rivera turned off'],
          [],
        ]);
      }));

    it('leaves alone what somebody without one pays', () =>
      test(async ({ client, editor, lease, autopay }) => {
        const home = await lease();
        const id = await autopay(home);
        expect(await turnOffLogin(editor, home.tenantId, { client, now: due })).toBeNull();
        expect(await client.autopay.findUniqueOrThrow({ where: { id } })).toMatchObject({
          stoppedAt: null,
        });
      }));

    it('is said to name a lease only while that waits for signatures', () =>
      rolledBack(prisma, async (client) => {
        const h = await createHome(client);
        const { organizationId, account, tenant, owner } = h;
        const { session, sign } = signing(client, organizationId);
        const { leaseId } = await createDraft(client, h);
        const read = async (id = tenant.id) =>
          (await tenantLogin(organizationId, id, { client }))!.signing;
        expect(await read()).toBe(false);
        await sendLeaseForSignature(organizationId, leaseId, client);
        expect(await read()).toBe(true);
        const data = { organizationId, name: 'Kim Lee' };
        expect(await read((await client.tenant.create({ data })).id)).toBe(false);
        // Theirs is there. The lease still waits for the owner.
        await sign(leaseId, await session(account, tenant.id));
        expect(await read()).toBe(true);
        await sign(leaseId, await session(owner));
        expect(await read()).toBe(false);

        const next = await createDraft(client, h, { unitId: h.otherUnit.id });
        await sendLeaseForSignature(organizationId, next.leaseId, client);
        expect(await read()).toBe(true);
        await client.leaseAgreement.updateMany({
          where: { leaseId: next.leaseId },
          data: { supersededAt: at('12-02T15:00') },
        });
        expect(await read()).toBe(false);
      }));
  });

  describe('notes', () => {
    it('can be put right, and still say who wrote them and when', () =>
      test(async ({ client, organizationId, tenant, note }) => {
        const [tenantId, somebody] = [await tenant(), await tenant('Kim Lee')];
        await note(tenantId, 'Called about the leak');
        const before = await client.tenantNote.findFirstOrThrow({ where: { tenantId } });
        expect(before.editedAt).toBeNull();
        const its = { id: before.id, tenantId };
        const read = () => client.tenantNote.findFirst({ where: { tenantId } });
        const options = { client, now: due };
        await changeTenantNote(organizationId, its, 'Called about the leak', options);
        expect(await read()).toEqual(before);
        await changeTenantNote(organizationId, its, 'Called twice', options);
        const after = { ...before, body: 'Called twice', editedAt: due };
        expect(await read()).toEqual(after);

        const gone = { message: 'This note was deleted.' };
        const theirs = await office(client);
        const wrong = [
          [organizationId, { ...its, tenantId: somebody }],
          [theirs.organizationId, its],
        ] as const;
        for (const [org, which] of wrong) {
          await expect(changeTenantNote(org, which, 'Mine', options)).rejects.toMatchObject(gone);
          await expect(deleteTenantNote(org, which, client)).rejects.toMatchObject(gone);
        }
        expect(await read()).toEqual(after);
        await note(tenantId, 'Moved the couch');
        await deleteTenantNote(organizationId, its, client);
        expect(await client.tenantNote.findMany({ where: { tenantId } })).toMatchObject([
          { body: 'Moved the couch' },
        ]);
        await expect(changeTenantNote(organizationId, its, 'Again', options)).rejects.toMatchObject(
          gone,
        );
      }));
  });

  describe('reminders', () => {
    it('go out the way the landlord sets it for each tenant', () =>
      test(async ({ client, organizationId, tenant, read }) => {
        const [tenantId, somebody] = [await tenant(), await tenant('Kim Lee')];
        const how = async (id = tenantId) => {
          const one = (await read(id))!;
          return [one.emailRemindersEnabled, one.smsRemindersEnabled];
        };
        const set = (channel: 'EMAIL' | 'SMS', on: boolean, org = organizationId) =>
          setReminders(org, tenantId, channel, on, client);
        expect(await how()).toEqual([true, false]);
        expect(await set('SMS', true)).toBe(true);
        expect(await how()).toEqual([true, true]);
        expect(await set('EMAIL', false)).toBe(true);
        expect(await how()).toEqual([false, true]);
        const theirs = await office(client);
        expect(await set('SMS', false, theirs.organizationId)).toBe(false);
        expect(await how()).toEqual([false, true]);
        expect(await how(somebody)).toEqual([true, false]);
      }));
  });

  describe('a tenant who was added by mistake', () => {
    it('goes with all that is only about them', () =>
      test(async (h) => {
        const { client, organizationId, tenant, note, login, removal, remove, forgotten } = h;
        const [tenantId, somebody] = [await tenant(), await tenant('Kim Lee')];
        expect(await removal(tenantId)).toEqual({ kept: [], gone: [] });
        await note(tenantId, 'Called');
        await note(tenantId, 'Called again');
        await note(somebody, 'Theirs');
        const userId = await login(tenantId);
        const token = `pm_${randomUUID()}`;
        await h.method(tenantId, 'card', token);
        await savedMethod(client, { organizationId, tenantId }, { removedAt: at('12-02T10:00') });
        const unitId = await h.home();
        const { id: application } = await client.application.create({
          data: {
            ...{ organizationId, unitId, applicantName: 'Alex', applicantEmail: 'a@example.test' },
            ...{ status: 'APPROVED', promotedTenantId: tenantId, promotedBy: 'Jordan' },
            promotedAt: at('12-02T10:00'),
          },
        });

        const gone = ['2 notes', 'their login', '1 saved payment method'];
        expect(await removal(tenantId)).toEqual({ kept: [], gone });
        // Whoever doesn't keep the books isn't told how somebody pays.
        expect((await removal(tenantId, false))!.gone).toEqual(['2 notes', 'their login']);
        // More would go than the question said.
        expect(await remove(tenantId, ['1 note'])).toEqual({ removal: { kept: [], gone } });
        expect(await h.read(tenantId)).not.toBeNull();
        expect(forgotten).not.toHaveBeenCalled();

        expect(await remove(tenantId, gone)).toEqual({ deleted: true });
        expect(await h.read(tenantId)).toBeNull();
        expect(await client.user.findUnique({ where: { id: userId } })).toBeNull();
        expect(await client.tenantNote.findMany({ where: { organizationId } })).toMatchObject([
          { body: 'Theirs' },
        ]);
        expect(await client.paymentMethod.count({ where: { organizationId } })).toBe(0);
        // What was removed before is no news for the provider.
        expect(forgotten.mock.calls).toEqual([[{ token }]]);
        // They still applied, and can be made a tenant again.
        expect(
          await client.application.findUniqueOrThrow({ where: { id: application } }),
        ).toMatchObject({
          ...{ status: 'APPROVED', promotedTenantId: null, promotedAt: null, promotedBy: null },
        });
        expect(await remove(tenantId, [])).toBeNull();
        expect(await removal(tenantId)).toBeNull();
      }));

    it('goes even if the provider says no', () =>
      test(async ({ tenant, method, remove, read, forgotten }) => {
        const said = vi.spyOn(console, 'error').mockImplementation(() => {});
        const tenantId = await tenant();
        await method(tenantId, 'card');
        await method(tenantId, 'ach');
        forgotten.mockRejectedValueOnce(new Error('down'));
        expect(await remove(tenantId, ['2 saved payment methods'])).toEqual({ deleted: true });
        expect(await read(tenantId)).toBeNull();
        expect(forgotten).toHaveBeenCalledTimes(2);
        expect(said).toHaveBeenCalledOnce();
        said.mockRestore();
      }));

    it('is somebody else’s business at another landlord', () =>
      test(async ({ client, organizationId, tenant, read }) => {
        const theirs = await office(client);
        const tenantId = await tenant();
        expect(await theirs.removal(tenantId)).toBeNull();
        expect(await theirs.remove(tenantId, [])).toBeNull();
        expect(await read(tenantId)).toMatchObject({ organizationId });
      }));

    it('takes an invite along, and an autopay that was turned off long ago', () =>
      test(async ({ client, tenant, home, autopay, login, removal, remove, read }) => {
        const tenantId = await tenant();
        await login(tenantId, null);
        await autopay({ tenantId, unitId: await home() }, { stoppedAt: agreed });
        const gone = ['their invite', '1 saved payment method'];
        expect(await removal(tenantId)).toEqual({ kept: [], gone });
        expect(await remove(tenantId, gone)).toEqual({ deleted: true });
        expect(await read(tenantId)).toBeNull();
        expect(await client.autopay.count({ where: { tenantId } })).toBe(0);
      }));
  });

  describe('a tenant with a record', () => {
    /** They stay, whatever the question named. */
    const stays = async ({ removal, remove, read }: Office, id: string, kept: string[]) => {
      const found = await removal(id);
      expect(found).toEqual({ kept, gone: expect.any(Array) });
      expect(await remove(id, found!.gone)).toEqual({ removal: found });
      expect(await read(id)).not.toBeNull();
    };

    it('stays for every lease that names them, once each', () =>
      test(async (h) => {
        const { client, organizationId, lease, tenant } = h;
        const [tenantId, unitId] = [await tenant(), await h.home()];
        const on = await lease({ tenantId });
        await stays(h, tenantId, ['1 lease']);
        // One they left, and one of which only the history tells.
        const [left, told] = [await lease(), await lease()];
        const their = { organizationId, tenantId };
        await client.formerTenant.create({
          data: { ...their, leaseId: left.id, leftOn: d('2026-12-20') },
        });
        const events: Prisma.LeaseEventUncheckedCreateInput[] = [
          { ...their, leaseId: told.id, kind: 'NOTE' },
          { ...their, leaseId: on.id, kind: 'NOTE' },
        ];
        await client.leaseEvent.createMany({ data: events });
        await stays(h, tenantId, ['3 leases']);
        const draft = await lease({ unitId, status: 'DRAFT', eSignStatus: 'NOT_SENT' });
        await client.leaseTenant.create({ data: { ...their, leaseId: draft.id } });
        await stays(h, tenantId, ['3 leases', '1 lease draft']);
        // What they paid with something of theirs.
        const paid = await lease();
        const paymentMethodId = await h.method(tenantId);
        const { id } = await h.pay(paid.id, '100.00', '2026-12-05');
        await client.payment.update({ where: { id }, data: { paymentMethodId } });
        await stays(h, tenantId, ['4 leases', '1 lease draft']);
      }));

    it('stays for a lease they were asked to sign, also once they are off it', () =>
      rolledBack(prisma, async (client) => {
        const h = await createHome(client);
        const { organizationId, tenant } = h;
        const { leaseId } = await createDraft(client, h);
        await sendLeaseForSignature(organizationId, leaseId, client);
        await client.leaseTenant.deleteMany({ where: { tenantId: tenant.id } });
        await client.leaseEvent.deleteMany({ where: { tenantId: tenant.id } });
        const found = await loadTenantRemoval(organizationId, tenant.id, { client, money: true });
        expect(found).toEqual({ kept: ['1 lease draft'], gone: ['their invite'] });
        expect(
          await deleteTenant(organizationId, tenant.id, found!.gone, { client, money: true }),
        ).toEqual({ removal: found });
      }));

    it('stays for a repair they asked for, and for one they wrote on', () =>
      test(async (h) => {
        const { client, organizationId, tenant, home, login } = h;
        const [tenantId, unitId] = [await tenant(), await home()];
        const { propertyId } = await client.unit.findUniqueOrThrow({ where: { id: unitId } });
        const place = { organizationId, propertyId, unitId };
        const repair = (title: string, data = {}) =>
          client.maintenanceRequest.create({ data: { ...place, title, ...data } });
        await repair('Leak', { tenantId });
        await stays(h, tenantId, ['1 repair']);

        // Somebody who only wrote on the repair of another.
        const [writer, theirs] = [await tenant('Kim Lee'), await repair('Door')];
        const actorId = await login(writer);
        const said = { organizationId, actorId, kind: 'COMMENT', body: 'Me too' };
        await client.maintenanceEvent.createMany({
          data: [theirs, theirs].map(({ id }) => ({ ...said, maintenanceRequestId: id })),
        });
        await stays(h, writer, ['1 repair']);
        // The same one they asked for.
        await client.maintenanceRequest.update({
          where: { id: theirs.id },
          data: { tenantId: writer },
        });
        await stays(h, writer, ['1 repair']);
      }));

    it('stays for what they wrote about a home as they moved in', () =>
      rolledBack(prisma, async (client) => {
        const h = await messageLandlord(client, at('12-05T15:00'));
        const { organizationId, dana, kim, shared } = h;
        const roomId = await h.room(await h.start(dana, shared.id), 'Kitchen');
        await client.conditionEntry.create({
          data: {
            ...{ organizationId, roomId, text: 'Scratched' },
            ...{ side: 'TENANT', by: 'Dana Das', byId: dana.id },
          },
        });
        await client.leaseTenant.deleteMany({ where: { leaseId: shared.id } });
        const removal = (tenantId: string) =>
          loadTenantRemoval(organizationId, tenantId, { client, money: true });
        expect(await removal(dana.id)).toEqual({ kept: ['1 lease'], gone: ['their login'] });
        expect(await removal(kim.id)).toEqual({ kept: [], gone: ['their login'] });
      }));

    it('stays for messages, but not for a conversation nobody wrote in', () =>
      rolledBack(prisma, async (client) => {
        const h = await messageLandlord(client, at('12-05T15:00'));
        const { organizationId, jordan, dana, kim, shared } = h;
        await h.write(jordan, [dana, kim], 'Welcome');
        await h.write(kim, [dana, kim], 'Thank you', 1);
        await client.leaseTenant.deleteMany({ where: { leaseId: shared.id } });
        const options = { client, money: true };
        const removal = (id: string) => loadTenantRemoval(organizationId, id, options);
        const found = { kept: ['2 messages'], gone: ['their login'] };
        expect([await removal(dana.id), await removal(kim.id)]).toEqual([found, found]);
        // One was only opened.
        const members = h.members(dana);
        const { id: conversationId } = await client.conversation.create({
          data: { organizationId, members, tenants: { create: { tenantId: dana.id } } },
        });
        await client.conversation.deleteMany({
          where: { organizationId, id: { not: conversationId } },
        });
        expect(await deleteTenant(organizationId, dana.id, ['their login'], options)).toEqual({
          deleted: true,
        });
        expect(await client.conversation.count({ where: { organizationId } })).toBe(0);
      }));
  });

  it('keeps somebody whom a lease is written for at that very moment', async () => {
    const h = await office(prisma);
    const { organizationId } = h;
    try {
      const tenantId = await h.tenant();
      const { id: leaseId } = await h.lease({ status: 'DRAFT', eSignStatus: 'NOT_SENT' });
      const answer = await whileOpen(
        prisma,
        (tx) => tx.leaseTenant.create({ data: { organizationId, leaseId, tenantId } }),
        () => deleteTenant(organizationId, tenantId, [], { client: other, money: true }),
      );
      expect(answer).toEqual({ removal: { kept: ['1 lease draft'], gone: [] } });
      expect(await h.read(tenantId)).not.toBeNull();
    } finally {
      await prisma.organization.delete({ where: { id: organizationId } });
    }
  }, 30_000);
});
