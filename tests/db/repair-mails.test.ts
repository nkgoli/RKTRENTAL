import type { PrismaClient, MaintenanceStatus, Prisma } from '@prisma/client';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { connect } from '@/lib/db/connect';
import type { OpenChannel } from '@/lib/mail/channel';
import { composeDescription } from '@/lib/maintenance/description';
import { sendLeftRepairMails, sendRepairMails } from '@/lib/maintenance/news';
import type { ReminderTransport } from '@/lib/notifications/reminder-transport';
import { keepsGoing, rolledBack } from './rolled-back';
import { stayLandlord } from './stay-landlord';

const now = new Date('2026-12-28T17:00:00Z');
const ORIGIN = 'https://rent.example.test';
type Send = ReminderTransport['send'];
type Who = { id: string; userId?: string };

describe.skipIf(process.env.RUN_DB_INTEGRATION !== '1')('emails about repairs', () => {
  const prisma = connect();
  afterAll(() => prisma.$disconnect());

  async function office(client: PrismaClient) {
    const landlord = await stayLandlord(client, now);
    const { organizationId, alex, lives } = landlord;
    const { unitId, id: leaseId } = await lives([alex], '2026-09-01');
    const { propertyId } = await client.unit.findUniqueOrThrow({ where: { id: unitId } });
    const { userId } = await client.tenant.findUniqueOrThrow({ where: { id: alex.id } });
    const after = (minutes: number) => new Date(now.getTime() + minutes * 60_000);

    const event = (
      requestId: string,
      actor: Who,
      minutes: number,
      over: Partial<Prisma.MaintenanceEventUncheckedCreateInput>,
    ) =>
      client.maintenanceEvent.create({
        data: {
          organizationId,
          maintenanceRequestId: requestId,
          actorId: actor.id === alex.id ? userId : actor.id,
          kind: 'COMMENT',
          createdAt: after(minutes),
          ...over,
        },
      });
    /** Somebody reports a repair of Alex's, so many minutes after `now`. */
    const report = async (
      by: Who,
      minutes = 0,
      over: Partial<Prisma.MaintenanceRequestUncheckedCreateInput> = {},
    ) => {
      const { id } = await client.maintenanceRequest.create({
        data: {
          ...{ organizationId, propertyId, unitId, tenantId: alex.id },
          title: 'The sink leaks',
          createdAt: after(minutes),
          ...over,
        },
      });
      await event(id, by, minutes, { kind: 'CREATED' });
      return id;
    };
    const comment = (requestId: string, by: Who, body: string, minutes: number) =>
      event(requestId, by, minutes, { body });
    const move = async (requestId: string, by: Who, status: MaintenanceStatus, minutes: number) => {
      await client.maintenanceRequest.update({ where: { id: requestId }, data: { status } });
      await event(requestId, by, minutes, { kind: 'STATUS_CHANGED', toStatus: status });
    };

    const send = vi.fn<Send>(async () => ({ status: 'ACCEPTED' }));
    const live: OpenChannel = {
      mode: 'live',
      origin: ORIGIN,
      transport: { name: 'smtp', send } as unknown as ReminderTransport,
    };
    /** Sends what is due then, and says to whom. */
    const round = async (minutes: number, requestId?: string) => {
      send.mockClear();
      await sendRepairMails(organizationId, live, { client, now: after(minutes), requestId });
      return send.mock.calls.map(([{ recipient }]) => recipient.split(/[.-]/)[0]).sort();
    };
    const mail = () => send.mock.calls[0][0];
    return { ...landlord, leaseId, unitId, after, report, comment, move, send, round, mail };
  }
  type Office = Awaited<ReturnType<typeof office>>;
  const check = (title: string, run: (office: Office, client: PrismaClient) => Promise<void>) =>
    it(title, () =>
      rolledBack(prisma, async (transaction) => {
        const client = keepsGoing(transaction);
        await run(await office(client), client);
      }),
    );

  check('tell everybody who does repairs about a new one, at once', async (o, client) => {
    const { alex, jordan } = o;
    await o.manager('Robin Hale', { role: 'HELPER', areas: ['REPAIRS'] });
    await o.manager('Noor Haddad', { role: 'HELPER', areas: ['LEASING'] });
    await o.manager('Quiet Quinn', { emailNotificationsEnabled: false });
    await o.manager('Invited Ivy', { passwordHash: null });
    const id = await o.report(alex, 0, {
      description: composeDescription(
        { category: 'Water', where: 'Kitchen', entry: 'home' },
        'The sink leaks.\r\n\r\nThere is a bucket under it.',
      ),
      priority: 'HIGH',
    });
    for (const name of ['a', 'b']) {
      const { id: documentId } = await client.document.create({
        data: {
          ...{ organizationId: o.organizationId, leaseId: o.leaseId, kind: 'PHOTO' },
          ...{ name, storageKey: `${id}-${name}`, mimeType: 'image/jpeg', sizeBytes: 1 },
        },
      });
      await client.maintenancePhoto.create({
        data: {
          ...{ organizationId: o.organizationId, maintenanceRequestId: id, documentId },
          ...{ storageKey: `${id}-${name}`, sizeBytes: 1, mimeType: 'image/jpeg' },
        },
      });
    }
    expect(await o.round(0)).toEqual(['jordan', 'robin']);
    expect(o.mail()).toMatchObject({
      subject: 'New repair: The sink leaks, Maple Court 101',
      replyTo: alex.email,
      body: [
        'Hello Jordan Mills,',
        'The sink leaks.',
        'There is a bucket under it.',
        [
          'Home: Maple Court 101',
          'From: Alex Rivera',
          'Room: Kitchen',
          'Type: Water',
          'Priority: High',
          'Entry: I need to be home — call first',
          'Photos: 2',
        ].join('\n'),
        `View repair:\n${ORIGIN}/maintenance/${id}/edit`,
        'Harbor Homes',
        'To stop these emails, turn off Email notices in your account menu.',
      ].join('\n\n'),
    });
    expect(await o.round(1)).toEqual([]);

    const urgent = await o.report(alex, 5, { priority: 'URGENT', title: 'Water everywhere' });
    expect(await o.round(5, urgent)).toEqual(['jordan', 'robin']);
    expect(o.mail().subject).toBe('Urgent repair: Water everywhere, Maple Court 101');
    expect(jordan.id).toBeTruthy();
  });

  check('say nothing about what the landlord wrote down or has dealt with', async (o) => {
    const { alex, jordan } = o;
    await o.report(jordan);
    const seen = await o.report(alex, 1);
    await o.move(seen, jordan, 'IN_PROGRESS', 2);
    expect(await o.round(10)).toEqual([]);
  });

  check('take a tenant’s comments to whoever looks after the repair', async (o, client) => {
    const { alex, jordan } = o;
    const casey = await o.manager('Casey Ford');
    const id = await o.report(alex);
    await o.round(0);
    await o.comment(id, alex, 'It got worse.', 3);
    expect(await o.round(3.5)).toEqual([]);
    expect(await o.round(4.5)).toEqual(['casey', 'jordan']);
    expect(o.mail()).toMatchObject({
      subject: 'Comment from Alex Rivera: The sink leaks',
      replyTo: alex.email,
      body: expect.stringContaining(`Reply:\n${ORIGIN}/maintenance/${id}/edit`),
    });
    expect(o.mail().body).toContain(
      'It got worse.\n\nRepair: The sink leaks\nHome: Maple Court 101',
    );

    await o.move(id, casey, 'ASSIGNED', 6);
    await o.comment(id, alex, 'When?', 10);
    await o.comment(id, alex, 'I’m home all day.', 10.5);
    expect(await o.round(12)).toEqual(['casey']);
    expect(o.mail().body).toContain('When?\n\nI’m home all day.');
    expect(o.mail().body).not.toContain('It got worse.');

    // Casey has other work now.
    await client.user.update({
      where: { id: casey.id },
      data: { role: 'HELPER', areas: ['MONEY'] },
    });
    await o.comment(id, alex, 'Hello?', 20);
    expect(await o.round(22)).toEqual(['jordan']);
    await o.move(id, jordan, 'DONE', 23);
    // Done, and still not right.
    await o.comment(id, alex, 'It leaks again.', 30);
    expect(await o.round(32)).toEqual(['jordan']);
  });

  check('take the landlord’s comments to the tenant', async (o, client) => {
    const { alex, jordan, organizationId } = o;
    const id = await o.report(alex);
    await o.round(0);
    await o.comment(id, jordan, 'The plumber comes on Friday.\nPlease be home.', 5);
    expect(await o.round(5.5)).toEqual([]);
    expect(await o.round(7)).toEqual(['alex']);
    expect(o.mail()).toMatchObject({
      subject: 'Comment from Jordan Mills: The sink leaks',
      replyTo: jordan.email,
      body: [
        'Hello Alex Rivera,',
        'The plumber comes on Friday.',
        'Please be home.',
        'Repair: The sink leaks\nHome: Maple Court 101',
        `Reply:\n${ORIGIN}/repairs#request-${id}`,
        'Harbor Homes',
        'To stop these emails, turn off Email notices in your account menu.',
      ].join('\n\n'),
    });
    // Alex answers, so they have read the next one as well.
    await o.comment(id, jordan, 'Between 2 and 4.', 10);
    await o.comment(id, alex, 'That’s fine.', 11);
    expect(await o.round(15)).toEqual(['jordan']);
    expect(o.mail().body).toContain('That’s fine.');

    // Somebody who can't sign in has nothing but the email.
    await client.tenant.update({ where: { id: alex.id }, data: { userId: null } });
    await o.comment(id, jordan, 'All done.', 20);
    expect(await o.round(22)).toEqual(['alex']);
    expect(o.mail().body).toContain('To answer, reply to this email.');
    expect(o.mail().body).not.toContain(ORIGIN);
    // Whoever has moved out has nothing to do with it any more.
    await client.lease.updateMany({
      where: { organizationId, id: o.leaseId },
      data: { status: 'TERMINATED', moveOutDate: new Date('2026-12-27') },
    });
    await o.comment(id, jordan, 'The invoice is in.', 30);
    expect(await o.round(35)).toEqual([]);
  });

  check('try again after a failure, and give up on what is old', async (o, client) => {
    const { alex, jordan } = o;
    const id = await o.report(alex);
    o.send.mockResolvedValueOnce({ status: 'FAILED', errorCode: 'SMTP_UNREACHABLE' });
    expect(await o.round(0)).toEqual(['jordan']);
    await o.comment(id, alex, 'It got worse.', 30);
    expect(await o.round(60)).toEqual(['jordan']);
    expect(o.mail().subject).toBe('New repair: The sink leaks, Maple Court 101');
    expect(o.mail().body).toContain('It got worse.');
    expect(await o.round(120)).toEqual([]);

    await o.report(alex, 200, { title: 'The door sticks' });
    expect(await o.round(200 + 3 * 24 * 60 + 1)).toEqual([]);
    expect(await client.emailDelivery.count({ where: { recipient: jordan.email } })).toBe(2);
  });

  check('leave with the next round in a sandbox, too', async (o, client) => {
    const { alex, jordan, organizationId } = o;
    const other = await stayLandlord(client, now);
    const id = await o.report(alex);
    await sendLeftRepairMails({ client, now, env: { ROCKETRENTAL_SANDBOX: 'true' } });
    const mails = await client.emailDelivery.findMany({ where: { organizationId } });
    expect(mails).toMatchObject([
      { kind: 'REPAIR', status: 'RECORDED', recipient: jordan.email.toLowerCase() },
    ]);
    expect(mails[0].html).toContain(`http://localhost:3000/maintenance/${id}/edit`);
    expect(
      await client.emailDelivery.count({ where: { organizationId: other.organizationId } }),
    ).toBe(0);
  });
});
