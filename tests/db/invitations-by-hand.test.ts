import { randomUUID } from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { changeApplication, withdrawApplication } from '@/lib/applications/change';
import { parseApplication } from '@/lib/applications/fields';
import { invitationLink } from '@/lib/applications/invitation-policy';
import {
  completeInvitation,
  createInvitation,
  getApplicantInvitation,
  getManagerInvitation,
  manageInvitation,
  type Manager,
} from '@/lib/applications/invitations';
import { connect } from '@/lib/db/connect';
import {
  AppliedError,
  correctInvite,
  invitePerson,
  withdrawInvite,
  type InviteError,
} from '@/lib/leasing/invite';
import type { ReminderTransport } from '@/lib/notifications/reminder-transport';
import { applied } from './applied';
import { rolledBack } from './rolled-back';
import { inside, whileOpen } from './while-open';

/** What the office puts right about somebody it asked to apply, takes back, or asks once more. */

const env = {
  APPLICATIONS_INVITATION_SECRET: 'synthetic-invitation-secret-at-least-32-characters',
  APPLICATIONS_PUBLIC_ORIGIN: 'https://homes.example.test',
};
const GONE = { message: 'This invitation is gone. Reload the page.' };
const USED = { message: 'This application has already been submitted.' };
const DEAD = { message: 'This invitation is invalid or has expired.' };

type Person = { name?: string; email?: string; unitId?: string };

async function office(client: PrismaClient) {
  const now = new Date();
  const h = await applied(client, now);
  const { actor, organizationId } = h;
  const elena = {
    ...{ name: 'Elena Vargas', email: `elena-${randomUUID()}@example.test` },
    unitId: h.unit.id,
  };
  const send = vi.fn<ReminderTransport['send']>(async () => ({ status: 'ACCEPTED' }));
  const transport = async () => ({ name: 'smtp', send });
  const find = (id: string) =>
    client.applicationInvitation.findUnique({
      where: { id },
      include: { attempts: { orderBy: { createdAt: 'desc' } } },
    });
  const see = async (id: string) => (await find(id))!;
  const token = async (id: string) =>
    invitationLink((await see(id)).tokenCipher, env)
      .split('/')
      .at(-1)!;
  const filled = (secret: string, intent: 'save' | 'submit', fullName = 'Elena Vargas') => ({
    ...{ token: secret, intent, confirmed: true, fullName, phone: '5125550188' },
    ...{ monthlyIncome: '6200', moveInDate: '2027-02-01' },
  });
  return {
    ...h,
    ...{ client, now, elena, send, find, see, token, filled },
    sent: () => send.mock.calls.map(([message]) => message),
    invite: async (over: Person = {}, at = client) =>
      (
        await invitePerson(
          actor,
          { ...elena, ...over, requestKey: randomUUID() },
          { client: at, env, transport },
        )
      ).id,
    correct: (id: string, over: Person = {}, by: Manager = actor, at = client) =>
      correctInvite(by, id, { ...elena, ...over }, { client: at, env }),
    withdraw: (id: string, by: Manager = actor, at = client) =>
      withdrawInvite(by, id, { client: at }),
    manage: (id: string, intent: 'send' | 'renew', generation: number, at = client) =>
      manageInvitation(
        actor,
        id,
        { intent, generation, requestKey: randomUUID() },
        at,
        env,
        transport,
      ),
    /** Whether a link still opens an application. */
    opens: async (secret: string) => Boolean(await getApplicantInvitation(secret, client)),
    fill: (secret: string, intent: 'save' | 'submit' = 'submit', fullName?: string) =>
      completeInvitation(filled(secret, intent, fullName), client),
    /** Lets the minute pass in which no email goes out again. */
    wait: () =>
      client.applicationInvitationAttempt.updateMany({
        where: { invitation: { organizationId } },
        data: { createdAt: new Date(Date.now() - 61_000) },
      }),
    all: () =>
      client.applicationInvitation.findMany({
        where: { organizationId },
        orderBy: { createdAt: 'asc' },
      }),
  };
}
type Office = Awaited<ReturnType<typeof office>>;

const refusal = (run: Promise<unknown>) =>
  run.then(
    () => 'done',
    ({ field, message }: InviteError) => [field, message],
  );

describe.skipIf(process.env.RUN_DB_INTEGRATION !== '1')('invitations by hand (PostgreSQL)', () => {
  const [prisma, other] = [connect(), connect()];
  afterAll(() => Promise.all([prisma.$disconnect(), other.$disconnect()]));
  const test = (name: string, run: (h: Office) => Promise<void>) =>
    it(name, () => rolledBack(prisma, async (tx) => run(await office(tx))), 30_000);

  describe('put right', () => {
    test('keeps its link when only the name was wrong', async (h) => {
      const id = await h.invite();
      const secret = await h.token(id);
      const before = await h.see(id);
      expect(await h.correct(id, { name: '  Elena Varga ' })).toBe(false);
      expect(await h.see(id)).toEqual({
        ...before,
        ...{ applicantName: 'Elena Varga', draftName: null, updatedAt: expect.any(Date) },
      });
      // What they call themselves follows once they have written it down.
      await h.fill(secret, 'save', 'Elen Varga');
      const { draft, draftSavedAt } = await h.see(id);
      expect(draft).toMatchObject({ phone: '5125550188' });
      expect(await h.correct(id, { name: 'Elena Varga-Ruiz' })).toBe(false);
      expect(await h.see(id)).toMatchObject({
        ...{ applicantName: 'Elena Varga-Ruiz', draftName: 'Elena Varga-Ruiz' },
        ...{ draft, draftSavedAt, generation: 1 },
      });
      expect(await h.opens(secret)).toBe(true);
      // The email is another matter: nobody gets a second one for it.
      expect(h.send).toHaveBeenCalledTimes(1);
    });

    test('leaves everything alone when nothing was wrong', async (h) => {
      const id = await h.invite();
      const secret = await h.token(id);
      // An address is the same in capitals.
      expect(await h.correct(id, { email: ` ${h.elena.email.toUpperCase()} ` })).toBe(false);
      expect(await h.see(id)).toMatchObject({ applicantEmail: h.elena.email, generation: 1 });
      expect(await h.opens(secret)).toBe(true);
    });

    test('has a link of its own for another address, and shows it nothing', async (h) => {
      const id = await h.invite();
      const secret = await h.token(id);
      await h.fill(secret, 'save');
      const email = `right-${randomUUID()}@example.test`;
      expect(await h.correct(id, { email })).toBe(true);
      expect(await h.opens(secret)).toBe(false);
      await expect(h.fill(secret)).rejects.toMatchObject(DEAD);
      const row = await h.see(id);
      expect(row).toMatchObject({
        ...{ applicantEmail: email, applicantName: 'Elena Vargas', generation: 2 },
        ...{ draftName: null, draft: null, draftSavedAt: null, createdBy: 'manager' },
      });
      // A week from now, not from then.
      expect(row.expiresAt.getTime()).toBeGreaterThan(h.now.getTime() + 7 * 86_400_000);
      expect(h.send).toHaveBeenCalledTimes(1);

      // It goes out as soon as they want it to: the minute is about another link.
      await h.manage(id, 'send', 2);
      const next = await h.token(id);
      expect(h.sent()[1]).toMatchObject({
        recipient: email,
        body: expect.stringContaining(`https://homes.example.test/apply/${next}`),
      });
      expect((await h.see(id)).attempts).toMatchObject([{ generation: 2 }, { generation: 1 }]);
      const { application } = await h.fill(next);
      expect(await h.see(id)).toMatchObject({ applicationId: application });
      expect(await h.client.application.findUnique({ where: { id: application } })).toMatchObject({
        applicantEmail: email,
      });
    });

    test('is for another home, with what they have filled in', async (h) => {
      const id = await h.invite();
      const secret = await h.token(id);
      await h.fill(secret, 'save', 'Elen Varga');
      expect(await h.correct(id, { unitId: h.otherUnit.id, name: 'Elen Varga' })).toBe(true);
      // Somebody who has the email about the first one can't apply for the other by mistake.
      expect(await h.opens(secret)).toBe(false);
      expect(await h.see(id)).toMatchObject({
        ...{ unitId: h.otherUnit.id, generation: 2, draftName: 'Elen Varga' },
        ...{ draft: { phone: '5125550188' }, draftSavedAt: expect.any(Date) },
      });
      await h.manage(id, 'send', 2);
      expect(h.sent().map(({ subject }) => subject)).toEqual([
        ...['Apply for Test Oaks · Unit 1', 'Apply for Test Oaks · Unit 2'],
      ]);
      const { application } = await h.fill(await h.token(id));
      expect(await h.client.application.findUnique({ where: { id: application } })).toMatchObject({
        unitId: h.otherUnit.id,
      });
    });

    test('gets a link that works when the first has run out', async (h) => {
      const id = await h.invite();
      const over = { expiresAt: new Date(Date.now() - 1000) };
      await h.client.applicationInvitation.update({ where: { id }, data: over });
      // Another name alone doesn’t bring it back.
      expect(await h.correct(id, { name: 'Elen Varga' })).toBe(false);
      expect(await h.see(id)).toMatchObject(over);
      expect(await h.correct(id, { unitId: h.otherUnit.id })).toBe(true);
      expect(await h.opens(await h.token(id))).toBe(true);
    });

    test('says which part is wrong, and keeps what it was', async (h) => {
      const id = await h.invite();
      const before = await h.see(id);
      const { organizationId, client, otherUnit } = h;
      const elsewhere = await applied(client, h.now);
      for (const [over, field, message] of [
        [{ name: ' ' }, 'name', 'Enter their full name.'],
        [{ name: 'x'.repeat(200) }, 'name', 'Enter their full name.'],
        [{ email: '' }, 'email', 'Enter a valid email address.'],
        [{ email: 'elena' }, 'email', 'Enter a valid email address.'],
        [{ unitId: '' }, 'home', 'Choose a home.'],
        [{ unitId: 'nowhere' }, 'home', 'Choose a home.'],
        [{ unitId: elsewhere.unit.id }, 'home', 'Choose a home.'],
      ] as const)
        expect(await refusal(h.correct(id, over)), JSON.stringify(over)).toEqual([field, message]);
      const move = () => refusal(h.correct(id, { unitId: otherUnit.id }));
      const status = (to: 'ARCHIVED' | 'VACANT') =>
        client.unit.update({ where: { id: otherUnit.id }, data: { status: to } });
      const closed = (archivedAt: Date | null) =>
        client.property.updateMany({ where: { organizationId }, data: { archivedAt } });
      await status('ARCHIVED');
      expect(await move()).toEqual(['home', 'Choose a home.']);
      await status('VACANT');
      await closed(h.now);
      expect(await move()).toEqual(['home', 'Choose a home.']);
      // The one it has may be archived: a wrong name can be put right all the same.
      expect(await h.correct(id, { name: 'Elen Varga' })).toBe(false);
      await closed(null);
      const { applicantName, updatedAt, ...after } = await h.see(id);
      expect([applicantName, updatedAt]).toEqual(['Elen Varga', expect.any(Date)]);
      expect(before).toMatchObject(after);
    });

    test('gives nobody two for one home', async (h) => {
      const beside = `beside-${randomUUID()}@example.test`;
      const id = await h.invite();
      const second = await h.invite({ email: beside, name: 'Bo Side' });
      const asked = await h.token(second);
      const clash = () => refusal(h.correct(id, { email: beside }));
      expect(await clash()).toEqual(['email', 'They have an invitation for this home already.']);
      await h.fill(asked);
      expect(await clash()).toEqual(['email', 'They have applied for this home already.']);
      // The same person may have one for each home, until both are for one.
      const third = await h.invite({ unitId: h.otherUnit.id });
      expect(await refusal(h.correct(third))).toEqual([
        ...['email', 'They have an invitation for this home already.'],
      ]);
      expect((await h.all()).map((row) => [row.id, row.generation])).toEqual([
        ...[id, second, third].map((one) => [one, 1]),
      ]);
    });

    test('takes the place of one that is over', async (h) => {
      const beside = `beside-${randomUUID()}@example.test`;
      const old = await h.invite({ email: beside, name: 'Bo Side' });
      const { application } = await h.fill(await h.token(old));
      const id = await h.invite();
      await h.client.application.update({
        where: { id: application },
        data: { status: 'DECLINED', decidedAt: h.now, decidedBy: 'manager' },
      });
      expect(await h.correct(id, { email: beside })).toBe(true);
      expect(await h.all()).toMatchObject([{ id, applicantEmail: beside, applicationId: null }]);
      expect(await h.client.application.count({ where: { id: application } })).toBe(1);
    });

    test('is not possible once they have applied with it', async (h) => {
      const id = await h.invite();
      await h.fill(await h.token(id));
      const before = await h.see(id);
      await expect(h.correct(id, { name: 'Elen Varga' })).rejects.toMatchObject(USED);
      await expect(h.withdraw(id)).rejects.toMatchObject(USED);
      expect(await h.see(id)).toEqual(before);
    });

    test('is somebody’s own to do', async (h) => {
      const id = await h.invite();
      const before = await h.see(id);
      const { actor } = h;
      const strangers: Manager[] = [
        { ...actor, organizationId: (await applied(h.client, h.now)).organizationId },
        { ...actor, role: 'HELPER', areas: ['LEASING'], organizationId: 'nobody' },
      ];
      for (const stranger of strangers) {
        await expect(h.correct(id, {}, stranger)).rejects.toMatchObject(GONE);
        await expect(h.withdraw(id, stranger)).rejects.toMatchObject(GONE);
      }
      const denied = { message: 'Manager access required.' };
      for (const who of [
        { ...actor, role: 'OWNER' },
        { ...actor, role: 'TENANT' },
        { ...actor, role: 'HELPER', areas: ['REPAIRS', 'MONEY'] },
      ] as Manager[]) {
        await expect(h.correct(id, {}, who)).rejects.toMatchObject(denied);
        await expect(h.withdraw(id, who)).rejects.toMatchObject(denied);
      }
      expect(await h.see(id)).toEqual(before);
      const helper: Manager = { ...actor, role: 'HELPER', areas: ['LEASING'] };
      expect(await h.correct(id, { name: 'Elen Varga' }, helper)).toBe(false);
      await h.withdraw(id, helper);
      expect(await h.find(id)).toBeNull();
      await expect(h.correct(id)).rejects.toMatchObject(GONE);
      await expect(h.withdraw(id)).rejects.toMatchObject(GONE);
    });
  });

  describe('taken back', () => {
    test('leaves nothing, and they can be asked once more', async (h) => {
      const id = await h.invite();
      const beside = await h.invite({ email: `beside-${randomUUID()}@example.test` });
      const secret = await h.token(id);
      await h.fill(secret, 'save');
      await h.withdraw(id);
      expect((await h.all()).map((row) => row.id)).toEqual([beside]);
      expect(
        await h.client.applicationInvitationAttempt.findMany({
          where: { invitationId: { in: [id, beside] } },
        }),
      ).toMatchObject([{ invitationId: beside }]);
      expect(await h.opens(secret)).toBe(false);
      await expect(h.fill(secret)).rejects.toMatchObject(DEAD);

      const again = await h.invite();
      expect(again).not.toBe(id);
      expect(await h.see(again)).toMatchObject({ draft: null, generation: 1 });
      expect(h.send).toHaveBeenCalledTimes(3);
      expect(await h.opens(await h.token(again))).toBe(true);
    });

    test('works for a home that is archived and a link that has run out', async (h) => {
      const id = await h.invite();
      await h.client.applicationInvitation.update({
        where: { id },
        data: { expiresAt: new Date(Date.now() - 1000) },
      });
      await h.client.unit.update({ where: { id: h.unit.id }, data: { status: 'ARCHIVED' } });
      await h.withdraw(id);
      expect(await h.find(id)).toBeNull();
    });

    test('doesn’t trip over an email that is still on its way', async (h) => {
      const id = await h.invite();
      await h.wait();
      h.send.mockImplementationOnce(async () => {
        await h.withdraw(id);
        return { status: 'ACCEPTED' };
      });
      await h.manage(id, 'send', 1);
      expect(h.send).toHaveBeenCalledTimes(2);
      expect(await h.find(id)).toBeNull();
    });
  });

  describe('somebody asked once more', () => {
    /** They applied with their first invitation, after they had saved it once. */
    const apply = async (h: Office) => {
      const id = await h.invite();
      const secret = await h.token(id);
      await h.fill(secret, 'save');
      const { application } = await h.fill(secret);
      await h.wait();
      return { id, application: application! };
    };
    /** They get a link of their own again, and the first application stays what it was. */
    const beginsAgain = async (h: Office, id: string, application: string) => {
      const old = await h.token(id);
      const before = await h.see(id);
      expect(await h.invite({ name: 'Elena Varga' })).toBe(id);
      const next = await h.token(id);
      expect(next).not.toBe(old);
      expect(await h.opens(old)).toBe(false);
      const row = await h.see(id);
      expect(row).toMatchObject({
        ...{ applicationId: null, submittedAt: null },
        ...{ draft: null, draftName: null, draftSavedAt: null },
        ...{ applicantName: 'Elena Varga', generation: before.generation + 1 },
      });
      expect(row.createdAt.getTime()).toBeGreaterThan(before.createdAt.getTime());
      expect(h.sent().at(-1)!.body).toContain(next);
      const { application: second } = await h.fill(next);
      expect(second).not.toBe(application);
      expect(
        await h.client.application.count({ where: { id: { in: [application, second!] } } }),
      ).toBe(2);
    };

    test('has applied already, as long as that counts', async (h) => {
      const { id, application } = await apply(h);
      const asks = () => h.invite().catch((error: unknown) => error);
      for (const status of ['SUBMITTED', 'SCREENING', 'REVIEW', 'APPROVED'] as const) {
        await h.client.application.update({ where: { id: application }, data: { status } });
        const refused = await asks();
        expect(refused, status).toBeInstanceOf(AppliedError);
        expect(refused).toMatchObject({
          ...{ message: 'They have applied for this home already.', field: 'email' },
        });
      }
      expect(await h.see(id)).toMatchObject({ applicationId: application, generation: 1 });
      expect(h.send).toHaveBeenCalledTimes(1);
    });

    test('can apply again after a no', async (h) => {
      const { id, application } = await apply(h);
      await h.client.application.update({
        where: { id: application },
        data: { status: 'DECLINED', decidedAt: h.now, decidedBy: 'manager' },
      });
      await beginsAgain(h, id, application);
      expect(await h.see(id)).not.toMatchObject({ applicationId: application });
    });

    test('can apply again when they changed their mind', async (h) => {
      const { id, application } = await apply(h);
      await withdrawApplication(h.actor, application, { client: h.client, now: h.now });
      await beginsAgain(h, id, application);
    });

    test('can apply again when their application is for another home now', async (h) => {
      const { id, application } = await apply(h);
      const form = new FormData();
      for (const [name, value] of Object.entries({
        ...{ name: 'Elena Vargas', email: h.elena.email, home: h.otherUnit.id },
        appliedOn: '2026-12-20',
      }))
        form.append(name, value);
      const facts = parseApplication(form, h.now);
      if (!facts.ok) throw new Error(JSON.stringify(facts.problems));
      const options = { client: h.client, now: h.now };
      await changeApplication(h.organizationId, application, facts.data, options);
      // The page of their invitation leads to where it is now.
      expect(await getManagerInvitation(h.actor, id, h.client)).toMatchObject({
        unitId: h.unit.id,
        application: {
          ...{ id: application, unitId: h.otherUnit.id },
          unit: { propertyId: h.property.id },
        },
      });
      await beginsAgain(h, id, application);
    });

    test('can apply again once somebody else has lived there, but not before', async (h) => {
      const { client, organizationId, unit } = h;
      const lived = (from: number, to: number) =>
        client.lease.create({
          data: {
            ...{ organizationId, unitId: unit.id, status: 'ENDED', monthlyRent: 1500, deposit: 0 },
            ...{ startDate: new Date(Date.now() - from * 86_400_000) },
            endDate: new Date(Date.now() - to * 86_400_000),
          },
        });
      await lived(700, 400);
      const { id, application } = await apply(h);
      await client.application.update({
        where: { id: application },
        data: { status: 'APPROVED', decidedAt: h.now, decidedBy: 'manager' },
      });
      await expect(h.invite()).rejects.toBeInstanceOf(AppliedError);
      // They were chosen a year ago, moved in and have moved out since.
      const past = { createdAt: new Date(Date.now() - 380 * 86_400_000) };
      await client.applicationInvitation.update({ where: { id }, data: past });
      await lived(370, 10);
      await beginsAgain(h, id, application);
    });

    test('keeps the link they have, as long as it is open', async (h) => {
      const id = await h.invite();
      const secret = await h.token(id);
      await h.fill(secret, 'save');
      await h.wait();
      expect(await h.invite()).toBe(id);
      expect(await h.token(id)).toBe(secret);
      expect(await h.see(id)).toMatchObject({ draft: { phone: '5125550188' }, generation: 1 });
      expect(h.send).toHaveBeenCalledTimes(2);
    });

    test('gets it once more when nobody knows what became of the last email', async (h) => {
      h.send.mockResolvedValueOnce({ status: 'UNCERTAIN' });
      const id = await h.invite();
      expect((await h.see(id)).attempts).toMatchObject([{ status: 'UNCERTAIN' }]);
      await expect(h.invite()).rejects.toMatchObject({
        message: 'Wait a minute before sending it again.',
      });
      expect(h.send).toHaveBeenCalledTimes(1);
      await h.wait();
      expect(await h.invite()).toBe(id);
      expect(h.send).toHaveBeenCalledTimes(2);
      expect((await h.see(id)).attempts).toMatchObject([
        ...[{ status: 'ACCEPTED' }, { status: 'UNCERTAIN' }],
      ]);
    });
  });

  describe('two people at once', () => {
    const together = (name: string, run: (h: Office) => Promise<void>) =>
      it(
        name,
        async () => {
          const h = await office(prisma);
          try {
            await run(h);
          } finally {
            const { organizationId } = h;
            await prisma.applicationInvitation.deleteMany({ where: { organizationId } });
            await prisma.application.deleteMany({ where: { organizationId } });
            await prisma.tenant.deleteMany({ where: { organizationId } });
            await prisma.property.deleteMany({ where: { organizationId } });
            await prisma.organization.delete({ where: { id: organizationId } });
          }
        },
        30_000,
      );

    together('can’t hand in what has just been taken back', async (h) => {
      const id = await h.invite();
      const form = h.filled(await h.token(id), 'submit');
      const answer = await whileOpen(
        prisma,
        (tx) => h.withdraw(id, h.actor, inside(tx)),
        () => refusal(completeInvitation(form, other)),
      );
      expect(answer).toEqual([undefined, DEAD.message]);
      const { organizationId } = h;
      expect(await prisma.application.count({ where: { organizationId } })).toBe(0);
    });

    together('can’t hand in what is for somebody else now', async (h) => {
      const id = await h.invite();
      const form = h.filled(await h.token(id), 'submit');
      const email = `right-${randomUUID()}@example.test`;
      const answer = await whileOpen(
        prisma,
        (tx) => h.correct(id, { email }, h.actor, inside(tx)),
        () => refusal(completeInvitation(form, other)),
      );
      expect(answer).toEqual([undefined, DEAD.message]);
      expect(await h.see(id)).toMatchObject({ applicantEmail: email, applicationId: null });
    });

    together('ask the same person once', async (h) => {
      const { name: fullName, email, unitId } = h.elena;
      const ask = (client: PrismaClient) =>
        createInvitation(
          h.actor,
          { fullName, email, unitId, propertyId: h.property.id, requestKey: randomUUID() },
          client,
          env,
        );
      let first = '';
      const second = await whileOpen(
        prisma,
        async (tx) => {
          first = (await ask(inside(tx))).id;
        },
        () => ask(other),
      );
      expect(second.id).toBe(first);
      expect(await h.all()).toHaveLength(1);
    });

    together('can’t take back what has just been handed in', async (h) => {
      const id = await h.invite();
      const form = h.filled(await h.token(id), 'submit');
      const answer = await whileOpen(
        prisma,
        (tx) => completeInvitation(form, inside(tx)),
        () => refusal(h.withdraw(id, h.actor, other)),
      );
      expect(answer).toEqual([undefined, USED.message]);
      expect(await h.see(id)).toMatchObject({ applicationId: expect.any(String) });
    });

    together('can’t give one address to two', async (h) => {
      const first = await h.invite();
      const second = await h.invite({ email: `beside-${randomUUID()}@example.test` });
      const email = `right-${randomUUID()}@example.test`;
      const answer = await whileOpen(
        prisma,
        (tx) => h.correct(first, { email }, h.actor, inside(tx)),
        () => refusal(h.correct(second, { email }, h.actor, other)),
      );
      expect(answer).toEqual(['email', 'They have an invitation for this home already.']);
      expect((await h.see(first)).applicantEmail).toBe(email);
      expect((await h.see(second)).applicantEmail).not.toBe(email);
    });

    together('don’t send an email to the address that was wrong', async (h) => {
      const id = await h.invite();
      await h.wait();
      const email = `right-${randomUUID()}@example.test`;
      const answer = await whileOpen(
        prisma,
        (tx) => h.correct(id, { email }, h.actor, inside(tx)),
        () => refusal(h.manage(id, 'send', 1, other)),
      );
      expect(answer).toEqual([undefined, 'The invitation changed. Reload before continuing.']);
      expect(h.send).toHaveBeenCalledTimes(1);
    });

    together('can ask somebody whose invitation is just being taken back', async (h) => {
      const id = await h.invite();
      const again = await whileOpen(
        prisma,
        (tx) => h.withdraw(id, h.actor, inside(tx)),
        () => h.invite({}, other),
      );
      expect(again).not.toBe(id);
      expect((await h.all()).map((row) => row.id)).toEqual([again]);
    });
  });
});
