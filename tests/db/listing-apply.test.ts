import type { Prisma, PrismaClient } from '@prisma/client';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { FROM_LISTING, tokenHash } from '@/lib/applications/invitation-policy';
import { completeInvitation, getApplicantInvitation } from '@/lib/applications/invitations';
import { connect } from '@/lib/db/connect';
import { invitePerson } from '@/lib/leasing/invite';
import { loadLeasing } from '@/lib/leasing/load';
import { applicantMail, applyMode, sendApplyLink } from '@/lib/listings/apply';
import { tellApplication, tellQuestion } from '@/lib/listings/news';
import { openHome, type OpenHome } from '@/lib/listings/offered';
import { askQuestion } from '@/lib/listings/questions';
import {
  ReminderError,
  type ReminderTransport,
  type TransportMessage,
} from '@/lib/notifications/reminder-transport';
import { manager } from '../support/team';
import { d } from './landlord';
import { listingLandlord, type ListingLandlord } from './listing-landlord';
import { keepsGoing, rolledBack } from './rolled-back';

const env = {
  APPLICATIONS_INVITATION_SECRET: 'synthetic-invitation-secret-at-least-32-characters',
  APPLICATIONS_PUBLIC_ORIGIN: 'https://homes.example.test',
  ROCKETRENTAL_APP_URL: 'https://office.example.test',
};
const grace = { name: 'Grace Turner', email: 'grace@example.com' };
const DAY = 86_400_000;

describe.skipIf(process.env.RUN_DB_INTEGRATION !== '1')('applying by a page (PostgreSQL)', () => {
  const prisma = connect();
  afterAll(() => prisma.$disconnect());

  type At = ListingLandlord & {
    client: PrismaClient;
    home: () => Promise<string>;
    open: OpenHome;
    /** What left, oldest first. */
    sent: TransportMessage[];
    channel: ReminderTransport;
    send: (person?: { name: string; email: string }, now?: Date) => Promise<string | null>;
    /** Lets the minute pass in which nothing is sent again. */
    wait: () => Promise<unknown>;
    fill: (token: string, intent?: 'save' | 'submit') => ReturnType<typeof completeInvitation>;
  };
  const test = (run: (at: At) => Promise<void>, over = {}) =>
    rolledBack(prisma, async (inside) => {
      const client = keepsGoing(inside);
      const landlord = await listingLandlord(client, new Date());
      const [, , slug, home] = (await landlord.list(over)).href.split('/');
      const open = (await openHome(slug, home, client)) as OpenHome;
      const sent: TransportMessage[] = [];
      const channel: ReminderTransport = {
        name: 'smtp',
        send: async (message) => {
          sent.push(message);
          return { status: 'ACCEPTED', providerId: message.id };
        },
      };
      await run({
        ...{ ...landlord, client, open, sent, channel },
        send: (person = grace, now = new Date()) =>
          sendApplyLink(open, person, { client, env, transport: async () => channel, now }),
        wait: () =>
          client.applicationInvitationAttempt.updateMany({
            where: { invitation: { organizationId: landlord.organizationId } },
            data: { createdAt: new Date(Date.now() - 61_000) },
          }),
        fill: (token, intent = 'submit') =>
          completeInvitation(
            {
              ...{ token, intent, confirmed: true, fullName: grace.name, phone: '5125550188' },
              ...{ monthlyIncome: '6200', moveInDate: '2027-02-01' },
            },
            client,
          ),
      });
    });

  it('is possible where an email with a link can go out', () =>
    test(async ({ client, organizationId, channel }) => {
      const mode = (transport: () => Promise<ReminderTransport>, given: object = env) =>
        applyMode(organizationId, { client, env: { ...given }, transport });
      expect(await mode(async () => channel)).toBe('live');
      expect(await mode(async () => ({ ...channel, name: 'mock' }))).toBe('sandbox');
      expect(
        await mode(async () => {
          throw new ReminderError('SMTP_NOT_CONFIGURED');
        }),
      ).toBe('off');
      expect(await mode(async () => channel, {})).toBe('off');
      await expect(
        mode(async () => {
          throw new Error('database');
        }),
      ).rejects.toThrow('database');
    }));

  it('emails a link that opens their own application', () =>
    test(async ({ client, organizationId, unitId, send, sent, wait, fill }) => {
      const token = (await send())!;
      const [mail] = sent;
      expect(mail).toMatchObject({
        ...{ recipient: 'grace@example.com', senderName: 'Harbor Homes' },
        subject: expect.stringMatching(/^Apply for 1 Maple St, Unit \d+$/),
      });
      expect(mail.body).toContain('Here is the link you asked for.');
      expect(mail.body).toContain(`https://homes.example.test/apply/${token}`);
      // Whoever typed the address may be somebody else: nothing of them is in the email.
      expect(`${mail.body}${mail.html}`).not.toContain('Grace');
      const row = await client.applicationInvitation.findUniqueOrThrow({
        where: { tokenHash: tokenHash(token) },
      });
      expect(row).toMatchObject({
        ...{ organizationId, unitId, createdBy: FROM_LISTING, applicantName: 'Grace Turner' },
      });
      // Asked again at once, the email they have still holds. A while later it comes again.
      expect(await send()).toBe(token);
      expect(sent).toHaveLength(1);
      await wait();
      expect(await send()).toBe(token);
      expect(sent).toHaveLength(2);
      // Nobody who types their address can change what they have filled in.
      await fill(token, 'save');
      await wait();
      expect(await send({ ...grace, name: 'Somebody Else' })).toBe(token);
      expect(await getApplicantInvitation(token, client)).toMatchObject({
        ...{ applicantName: 'Grace Turner', draftName: 'Grace Turner' },
      });
    }));

  it('tells whoever has applied that they have', () =>
    test(async ({ client, send, sent, wait, fill, unitId, organizationId }) => {
      const token = (await send())!;
      const { application } = await fill(token);
      expect(await client.application.findUnique({ where: { id: application! } })).toMatchObject({
        ...{ unitId, applicantName: 'Grace Turner', applicantEmail: 'grace@example.com' },
      });
      // Handed in once.
      expect(await fill(token)).toEqual({ submitted: true });
      await wait();
      expect(await send()).toBe(token);
      await send();
      expect(sent.map(({ subject }) => subject.replace(/\d+$/, '#'))).toEqual([
        ...['Apply for 1 Maple St, Unit #', 'You applied for 1 Maple St, Unit #'],
      ]);
      expect(sent[1].body).toMatch(/Your application for 1 Maple St, Unit \d+ arrived on /);
      expect(sent[1].body).not.toContain('/apply/');
      // Once a day.
      await send(grace, new Date(Date.now() + DAY));
      expect(sent).toHaveLength(3);
      expect(await client.application.count({ where: { organizationId } })).toBe(1);
    }));

  it('tells nobody that way what was decided', () =>
    test(async ({ client, send, sent, wait, fill, organizationId }) => {
      const token = (await send())!;
      const { application } = await fill(token);
      const change = (data: Prisma.ApplicationUncheckedUpdateInput) =>
        client.application.update({ where: { id: application! }, data });
      await change({ status: 'DECLINED', decidedAt: new Date(), decidedBy: 'manager' });
      await wait();
      expect(await send()).toBe(token);
      expect(sent.map(({ subject }) => subject.replace(/\d+$/, '#'))).toEqual([
        ...['Apply for 1 Maple St, Unit #', 'You applied for 1 Maple St, Unit #'],
      ]);
      // Whoever withdrew knows that, and gets a link of their own once more.
      await change({ status: 'WITHDRAWN' });
      const next = (await send())!;
      expect(next).not.toBe(token);
      expect(sent[2].body).toContain(`https://homes.example.test/apply/${next}`);
      expect((await fill(next)).application).not.toBe(application);
      expect(await client.application.count({ where: { organizationId } })).toBe(2);
    }));

  it('sends the link again when nobody knows what became of the first', () =>
    test(async ({ channel, client, organizationId, send, sent, wait }) => {
      const { send: deliver } = channel;
      channel.send = async (message) => {
        await deliver(message);
        return { status: 'UNCERTAIN' };
      };
      const token = await send();
      expect(await send()).toBe(token);
      expect(sent).toHaveLength(1);
      await wait();
      expect(await send()).toBe(token);
      expect(sent).toHaveLength(2);
      expect(sent[1].body).toBe(sent[0].body);
      expect(
        await client.applicationInvitationAttempt.findMany({
          where: { invitation: { organizationId } },
        }),
      ).toMatchObject([{ status: 'UNCERTAIN' }, { status: 'UNCERTAIN' }]);
    }));

  it('keeps an invitation of the landlord as it is', () =>
    test(async ({ client, send, sent, organizationId, unitId, jordan, channel, wait }) => {
      const actor = { role: 'MANAGER' as const, organizationId, subjectId: jordan.id };
      const person = { unitId, ...grace, requestKey: crypto.randomUUID() };
      const { id } = await invitePerson(actor, person, {
        ...{ client, env, transport: async () => channel },
      });
      expect(sent[0].body).toMatch(/You’re invited to apply for Maple Court · Unit \d+/);
      await wait();
      const token = await send();
      const row = await client.applicationInvitation.findUniqueOrThrow({ where: { id } });
      expect(row).toMatchObject({ createdBy: jordan.id, tokenHash: tokenHash(token!) });
      expect(sent[1].body).toBe(sent[0].body);
    }));

  it('says no more of the home than its page', () =>
    test(
      async ({ client, send, sent, fill }) => {
        const token = (await send())!;
        await fill(token);
        await send();
        expect(sent.map(({ subject }) => subject)).toEqual([
          ...['Apply for 2-bed apartment in Austin', 'You applied for 2-bed apartment in Austin'],
        ]);
        expect(JSON.stringify(sent)).not.toMatch(/Maple|Unit/);
        const kept = await applicantMail(token, 'http://localhost:3000', client);
        expect(kept).toMatchObject({ recipient: 'grace@example.com' });
        expect(JSON.stringify(kept)).not.toMatch(/Maple|Unit/);
      },
      { showsAddress: false },
    ));

  it('shows a sandbox what it would have sent', () =>
    test(async ({ client, send, fill }) => {
      const token = (await send())!;
      const shown = async () => (await applicantMail(token, 'http://localhost:3000', client))!;
      expect((await shown()).content.action).toEqual({
        ...{ label: 'Start application', private: true },
        url: `http://localhost:3000/apply/${token}`,
      });
      await fill(token);
      expect((await shown()).content).toMatchObject({ heading: 'You have applied already' });
      expect((await shown()).content.action).toBeUndefined();
      expect(await applicantMail('x'.repeat(43), 'http://localhost:3000', client)).toBeNull();
    }));

  it('gives a new link once the old one has run out', () =>
    test(async ({ client, send, sent, wait }) => {
      const token = (await send())!;
      await wait();
      await client.applicationInvitation.update({
        where: { tokenHash: tokenHash(token) },
        data: { expiresAt: new Date(Date.now() - 1000) },
      });
      const next = (await send())!;
      expect(next).not.toBe(token);
      expect(sent[1].body).toContain(next);
      expect(await getApplicantInvitation(token, client)).toBeNull();
      expect(await getApplicantInvitation(next, client)).not.toBeNull();
    }));

  it('begins again when the home is free another time', () =>
    test(async ({ client, send, fill, lease, unitId, organizationId, list, wait }) => {
      const token = (await send())!;
      const { application } = await fill(token);
      const long = { startDate: d('2026-01-01'), endDate: d('2026-11-30'), term: 'FIXED' as const };
      await client.applicationInvitation.updateMany({
        where: { organizationId },
        data: { createdAt: d('2025-11-20'), submittedAt: d('2025-11-21') },
      });
      await client.application.update({
        where: { id: application! },
        data: { appliedAt: d('2025-11-21') },
      });
      await lease({ ...long, unitId, status: 'ENDED', signedAt: d('2025-12-15') });
      await list();
      await wait();
      const next = (await send())!;
      expect(next).not.toBe(token);
      const row = (await getApplicantInvitation(next, client))!;
      expect(row).toMatchObject({
        ...{ submittedAt: null, applicationId: null, draft: null, draftName: null, generation: 2 },
      });
      const again = await fill(next);
      expect(again.application).not.toBe(application);
      // Both stay, and only the new one is about today.
      expect(await client.application.count({ where: { organizationId } })).toBe(2);
      const { openings } = await loadLeasing(manager(organizationId), new Date(), { client });
      const opening = openings.find(({ home }) => home.id === unitId)!;
      expect(opening.applicants.map(({ id }) => id)).toEqual([again.application]);
    }));

  it('stops after sixty emails about one home in a day', () =>
    test(async ({ client, send, sent, unitId, organizationId }) => {
      const token = (await send())!;
      const { id } = await client.applicationInvitation.findUniqueOrThrow({
        where: { tokenHash: tokenHash(token) },
      });
      await client.applicationInvitationAttempt.createMany({
        data: Array.from({ length: 59 }, () => ({
          ...{ invitationId: id, generation: 1, requestKey: crypto.randomUUID() },
          ...{ createdBy: FROM_LISTING, status: 'ACCEPTED' as const },
        })),
      });
      const owen = { name: 'Owen Blake', email: 'owen@example.com' };
      expect(await send(owen)).toBeNull();
      expect(sent).toHaveLength(1);
      expect(await client.applicationInvitation.count({ where: { organizationId, unitId } })).toBe(
        1,
      );
      expect(await send(owen, new Date(Date.now() + 1.01 * DAY))).not.toBeNull();
      expect(sent).toHaveLength(2);
    }));

  it('shows in Leasing who asked for the link, by the name they write down', () =>
    test(async ({ client, send, organizationId, unitId }) => {
      const token = (await send())!;
      const invited = async () => {
        const { openings } = await loadLeasing(manager(organizationId), new Date(), { client });
        return openings.find(({ home }) => home.id === unitId)!.invited;
      };
      expect(await invited()).toMatchObject([{ name: 'Grace Turner', asked: true }]);
      await client.applicationInvitation.update({
        where: { tokenHash: tokenHash(token) },
        data: { draftName: 'Grace Turner-Hall' },
      });
      expect(await invited()).toMatchObject([{ name: 'Grace Turner-Hall', asked: true }]);
    }));

  describe('news for the landlord', () => {
    const asked = async ({ client, open }: At) =>
      (await askQuestion(
        open.listing,
        { ...grace, phone: '5125550188', text: 'Two cars?\n\nAnd a dog?' },
        { client },
      ))!;

    it('goes to whoever offered the home, and an answer to whoever asked', () =>
      test(async (at) => {
        const { client, jordan, unitId, sent, channel } = at;
        const id = await asked(at);
        const options = { client, env, transport: channel };
        await tellQuestion(id, options);
        await tellQuestion(id, options);
        expect(sent).toHaveLength(1);
        expect(sent[0]).toMatchObject({
          ...{ recipient: jordan.email, replyTo: 'grace@example.com' },
          subject: expect.stringMatching(/^Question about Maple Court \d+$/),
        });
        for (const part of ['Two cars?', 'And a dog?', 'grace@example.com', '5125550188'])
          expect(sent[0].body).toContain(part);
        expect(sent[0].body).toContain(`https://office.example.test/leasing?home=${unitId}`);
      }));

    it('goes to all who run the company once that person has left', () =>
      test(async (at) => {
        const { client, organizationId, manager, casey, jordan, sent, channel } = at;
        await manager('Quiet', { emailNotificationsEnabled: false });
        await manager('Invited', { passwordHash: null });
        await manager('Owner', { role: 'OWNER' });
        await client.user.delete({ where: { id: jordan.id } });
        const morgan = await manager('Morgan');
        await tellQuestion(await asked(at), { client, env, transport: channel });
        expect(sent.map(({ recipient }) => recipient).sort()).toEqual([casey.email, morgan.email]);
        expect(await client.emailDelivery.count({ where: { organizationId } })).toBe(2);
      }));

    it('stays in the app for whoever wants no emails, and without a mail server', () =>
      test(async (at) => {
        const { client, jordan, sent, channel } = at;
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        const id = await asked(at);
        // No address of the app to link to.
        const nowhere = { ...env, ROCKETRENTAL_APP_URL: '' };
        await tellQuestion(id, { client, env: nowhere, transport: channel });
        expect(warn).toHaveBeenCalledExactlyOnceWith('News about a listing were not emailed', {
          kind: 'LISTING_QUESTION',
        });
        warn.mockClear();
        await tellQuestion(id, { client, env: { ...env, ROCKETRENTAL_SANDBOX: 'false' } });
        await tellQuestion('nothing', { client, env, transport: channel });
        await client.user.update({
          where: { id: jordan.id },
          data: { emailNotificationsEnabled: false },
        });
        await tellQuestion(id, { client, env, transport: channel });
        expect(sent).toEqual([]);
        expect(warn).not.toHaveBeenCalled();
        warn.mockRestore();
      }));

    it('comes with an application, to whoever invited them', () =>
      test(async (at) => {
        const { client, jordan, casey, unitId, organizationId, sent, channel, send, fill } = at;
        const options = { client, env, transport: channel };
        const { application } = await fill((await send())!);
        await tellApplication(application!, options);
        await tellApplication(application!, options);
        await tellApplication('nothing', options);
        const actor = { role: 'MANAGER' as const, organizationId, subjectId: casey.id };
        const owen = { name: 'Owen Blake', email: 'owen@example.com' };
        const { id } = await invitePerson(
          actor,
          { unitId, ...owen, requestKey: crypto.randomUUID() },
          { client, env, transport: async () => channel },
        );
        const { applicationId } = await client.applicationInvitation.update({
          where: { id },
          data: {
            application: {
              create: {
                ...{ organizationId, unitId },
                ...{ applicantName: owen.name, applicantEmail: owen.email },
              },
            },
          },
        });
        await tellApplication(applicationId!, options);
        const news = sent.filter(({ subject }) => subject.startsWith('New application'));
        expect(news.map(({ recipient, replyTo }) => [recipient, replyTo])).toEqual([
          ...[
            [jordan.email, undefined],
            [casey.email, undefined],
          ],
        ]);
        expect(news[0].subject).toMatch(/^New application for Maple Court \d+$/);
        expect(news[0].body).toContain('Grace Turner applied for Maple Court');
        expect(news[1].body).toContain(`https://office.example.test/leasing?home=${unitId}`);
      }));
  });
});
