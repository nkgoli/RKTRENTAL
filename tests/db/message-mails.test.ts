import type { PrismaClient } from '@prisma/client';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { connect } from '@/lib/db/connect';
import type { OpenChannel } from '@/lib/mail/channel';
import { markSeen } from '@/lib/messages/store';
import { loadThread } from '@/lib/messages/load';
import { sendLeftMessageMails, sendMessageMails } from '@/lib/messages/news';
import type { ReminderTransport } from '@/lib/notifications/reminder-transport';
import { messageLandlord, type MessageLandlord } from './message-landlord';
import { keepsGoing, rolledBack } from './rolled-back';

const now = new Date('2026-12-28T17:00:00Z');
const ORIGIN = 'https://rent.example.test';
type Send = ReminderTransport['send'];

/** A mail server that takes everything, until it is told otherwise. */
function server() {
  const send = vi.fn<Send>(async () => ({ status: 'ACCEPTED' }));
  const channel: OpenChannel = {
    mode: 'live',
    origin: ORIGIN,
    transport: { name: 'smtp', send } as unknown as ReminderTransport,
  };
  return { channel, send };
}

describe.skipIf(process.env.RUN_DB_INTEGRATION !== '1')('emails about messages', () => {
  const prisma = connect();
  afterAll(() => prisma.$disconnect());
  type Office = MessageLandlord & {
    /** Sends what is due so many minutes after `now`, and says what has arrived. */
    round: (minutes: number) => Promise<string[]>;
    send: ReturnType<typeof server>['send'];
    channel: OpenChannel;
    of: (person: { email: string }) => string;
  };
  const check = (title: string, run: (office: Office, client: PrismaClient) => Promise<void>) =>
    it(title, () =>
      rolledBack(prisma, async (transaction) => {
        const client = keepsGoing(transaction);
        const landlord = await messageLandlord(client, now);
        const { channel, send } = server();
        const round = async (minutes: number) => {
          send.mockClear();
          await sendMessageMails(landlord.organizationId, channel, {
            client,
            now: landlord.after(minutes),
          });
          return send.mock.calls.map(([{ recipient }]) => name(recipient)).sort();
        };
        const name = (address: string) =>
          address.split(/[.-]/)[0].replace(/^./, (letter) => letter.toUpperCase());
        const of = ({ email }: { email: string }) => email;
        await run({ ...landlord, channel, send, round, of }, client);
      }),
    );

  check('go to every tenant who has not looked', async (o, client) => {
    const { jordan, dana, kim } = o;
    await o.write(jordan, [dana, kim], 'The plumber comes on Friday.\n\nPlease be home.');
    expect(await o.round(2)).toEqual(['Dana', 'Kim']);
    const [{ subject, body, replyTo, senderName }] = o.send.mock.calls[0];
    expect(subject).toBe('Message from Jordan Mills');
    expect(replyTo).toBe(jordan.email);
    expect(senderName).toBe('Harbor Homes');
    expect(body).toBe(
      [
        'Hello Dana Das,',
        'The plumber comes on Friday.',
        'Please be home.',
        `Reply:\n${ORIGIN}/messages?with=${o.members(dana, kim)}`,
        'Harbor Homes',
        'To stop these emails, turn off Email notices in your account menu.',
      ].join('\n\n'),
    );
    // Once is enough.
    expect(await o.round(3)).toEqual([]);

    // Dana has read it, and there is something new.
    await o.write(jordan, [dana, kim], 'It is Saturday now.', 10);
    await markSeen(dana, o.members(dana, kim), 2, client);
    expect(await o.round(12)).toEqual(['Kim']);
    expect(o.send.mock.calls[0][0].body).not.toContain('Friday');
    expect(await loadThread(jordan, o.members(dana, kim), { client, now })).toMatchObject({
      people: expect.arrayContaining([
        expect.objectContaining({ name: 'Dana Das', seen: 2, mail: null }),
        expect.objectContaining({
          name: 'Kim Lee',
          seen: 0,
          mail: expect.objectContaining({ state: 'sent' }),
        }),
      ]),
    });
  });

  check('wait until somebody has finished writing', async (o) => {
    const { jordan, alex } = o;
    await o.write(jordan, [alex], 'One');
    expect(await o.round(0.5)).toEqual([]);
    await o.write(jordan, [alex], 'Two', 0.8);
    expect(await o.round(1.1)).toEqual([]);
    await o.write(jordan, [alex], 'Three', 1.6);
    expect(await o.round(2)).toEqual([]);
    expect(await o.round(2.7)).toEqual(['Alex']);
    expect(o.send.mock.calls[0][0].body).toContain('One\n\nTwo\n\nThree');

    // Not for ever: Alex would wait as long as somebody is typing.
    for (let minute = 10; minute < 16; minute++) await o.write(jordan, [alex], `${minute}`, minute);
    expect(await o.round(14.5)).toEqual([]);
    expect(await o.round(15.1)).toEqual(['Alex']);
  });

  check('are not needed by whoever is in the app', async (o, client) => {
    const { jordan, alex } = o;
    await o.write(alex, [alex], 'The heating is off.');
    await markSeen(jordan, alex.id, 1, client);
    await o.write(jordan, [alex], 'I’m on my way.', 0.5);
    await markSeen(alex, alex.id, 2, client);
    expect(await o.round(5)).toEqual([]);
    // Nor by anybody whom a colleague has relieved of it.
    await o.write(alex, [alex], 'Thank you!', 6);
    await o.write(jordan, [alex], 'You’re welcome.', 6.5);
    expect(await o.round(10)).toEqual(['Alex']);
  });

  check('reach those whose work it is, then whoever has answered', async (o, client) => {
    const { alex } = o;
    const casey = await o.manager('Casey Ford');
    await o.manager('Robin Hale', { role: 'HELPER', areas: ['REPAIRS'] });
    await o.manager('Noor Haddad', { role: 'HELPER', areas: ['LEASING'] });
    await o.manager('Quiet Quinn', { emailNotificationsEnabled: false });
    await o.write(alex, [alex], 'Can I get a second key?');
    expect(await o.round(2)).toEqual(['Casey', 'Jordan', 'Noor']);
    const [{ subject, body, replyTo }] = o.send.mock.calls[0];
    expect(subject).toBe('Message from Alex Rivera, Maple Court 101');
    expect(body).toContain('Home: Maple Court 101');
    expect(body).toContain(`Reply:\n${ORIGIN}/inbox?with=${alex.id}`);
    expect(replyTo).toBe(alex.email);

    await o.write(casey, [alex], 'Of course.', 3);
    // Alex answers, so Casey's has been read.
    await o.write(alex, [alex], 'Thank you! When?', 4);
    expect(await o.round(6)).toEqual(['Casey']);
    // Casey looks after repairs now.
    await client.user.update({
      where: { id: casey.id },
      data: { role: 'HELPER', areas: ['REPAIRS'] },
    });
    await o.write(alex, [alex], 'Hello?', 7);
    expect(await o.round(9)).toEqual(['Jordan', 'Noor']);
    expect(o.send.mock.calls[0][0].body).toContain('Hello?');
  });

  check('leave out what a colleague has answered already', async (o, client) => {
    const { alex } = o;
    const casey = await o.manager('Casey Ford');
    await o.write(alex, [alex], 'Can I get a second key?');
    await o.write(casey, [alex], 'Of course.', 0.5);
    await o.write(alex, [alex], 'Thank you! When?', 0.8);
    // It is for Jordan now: Casey looks after repairs.
    await client.user.update({
      where: { id: casey.id },
      data: { role: 'HELPER', areas: ['REPAIRS'] },
    });
    expect(await o.round(3)).toEqual(['Jordan']);
    const [{ body }] = o.send.mock.calls[0];
    expect(body).toContain('Thank you! When?');
    expect(body).not.toContain('second key');
  });

  check('are answered to whoever wrote, as long as that is their work', async (o, client) => {
    const { jordan, alex } = o;
    const casey = await o.manager('Casey Ford');
    await o.write(casey, [alex], 'The key is in the mailbox.');
    expect(await o.round(2)).toEqual(['Alex']);
    expect(o.send.mock.calls[0][0].replyTo).toBe(casey.email);
    await o.write(casey, [alex], 'Did you find it?', 3);
    await client.user.update({
      where: { id: casey.id },
      data: { role: 'HELPER', areas: ['REPAIRS'] },
    });
    expect(await o.round(5)).toEqual(['Alex']);
    expect(o.send.mock.calls[0][0].replyTo).toBe(jordan.email);
  });

  check('say whose words they are when both have written', async (o) => {
    const { dana, kim } = o;
    await o.write(dana, [dana, kim], 'The sink leaks.');
    await o.write(kim, [dana, kim], 'And the tap drips.', 0.2);
    await o.write(kim, [dana, kim], 'Both are in the kitchen.', 0.3);
    // Neither of them gets the other's.
    expect(await o.round(2)).toEqual(['Jordan']);
    const [{ subject, body, replyTo }] = o.send.mock.calls[0];
    expect(subject).toBe('Message from Dana Das and Kim Lee, Maple Court 102');
    expect(body).toContain(
      'Dana Das:\n\nThe sink leaks.\n\nKim Lee:\n\nAnd the tap drips.\n\nBoth are in the kitchen.',
    );
    // There is no one address for an answer.
    expect(replyTo).toBeUndefined();
  });

  check('are all that somebody without a login has', async (o, client) => {
    const { jordan, organizationId } = o;
    const { id } = await client.tenant.create({
      data: { organizationId, name: 'Lee Fox', email: 'Lee.Fox@example.test' },
    });
    const pdf = new TextEncoder().encode('%PDF-1.4\n%%EOF\n');
    await o.write(jordan, [{ id }], 'The house rules.', 0, {
      files: [{ name: 'House rules.pdf', type: '', body: pdf }],
    });
    expect(await o.round(2)).toEqual(['Lee']);
    const [{ body, replyTo, recipient }] = o.send.mock.calls[0];
    expect(recipient).toBe('lee.fox@example.test');
    expect(replyTo).toBe(jordan.email);
    expect(body).toBe(
      [
        'Hello Lee Fox,',
        'The house rules.',
        'Files: House rules.pdf',
        'To answer, reply to this email.',
        'Harbor Homes',
      ].join('\n\n'),
    );
  });

  check('go once to an address that two share', async (o, client) => {
    const { jordan, dana, kim, organizationId } = o;
    await client.tenant.updateMany({
      where: { organizationId, id: { in: [dana.id, kim.id] } },
      data: { email: 'both@example.test' },
    });
    await o.write(jordan, [dana, kim], 'Hello');
    expect(await o.round(2)).toEqual(['Both@example']);
    await o.write(jordan, [dana, kim], 'Hello again', 3);
    // One of them has read it for both.
    await markSeen(kim, o.members(dana, kim), 2, client);
    expect(await o.round(5)).toEqual([]);
  });

  check('are tried again together with what has come since', async (o, client) => {
    const { jordan, alex } = o;
    await o.write(jordan, [alex], 'One');
    o.send.mockResolvedValueOnce({ status: 'FAILED', errorCode: 'SMTP_UNREACHABLE' });
    expect(await o.round(2)).toEqual(['Alex']);
    expect((await o.thread(jordan, alex))!.people[0].mail).toMatchObject({
      state: 'failed',
      problem: 'The mail server can’t be reached.',
    });
    expect(await o.round(60)).toEqual(['Alex']);
    expect(await o.round(61)).toEqual([]);

    await o.write(jordan, [alex], 'Two', 62);
    o.send.mockResolvedValueOnce({ status: 'FAILED', errorCode: 'SMTP_UNREACHABLE' });
    await o.round(64);
    await o.write(jordan, [alex], 'Three', 65);
    expect(await o.round(67)).toEqual(['Alex']);
    const [{ body }] = o.send.mock.calls[0];
    expect(body).toContain('Two\n\nThree');
    expect(body).not.toContain('One');
    expect(await client.emailDelivery.count({ where: { kind: 'MESSAGE' } })).toBeGreaterThan(0);
  });

  check('tell every home what went to all of them', async (o) => {
    const { jordan } = o;
    await o.write(jordan, { building: o.propertyId }, 'The water is off on Friday.');
    expect(await o.round(2)).toEqual(['Alex', 'Dana', 'Kim']);
    for (const [{ body }] of o.send.mock.calls)
      expect(body).toContain('To: Everyone at Maple Court');
  });

  check('are no longer news after three days', async (o) => {
    await o.write(o.jordan, [o.alex], 'Hello');
    expect(await o.round(3 * 24 * 60 + 1)).toEqual([]);
  });

  check('are kept at once in a sandbox', async (o, client) => {
    const { jordan, alex, organizationId } = o;
    await o.write(jordan, [alex], 'Hello');
    const send = vi.fn();
    const channel: OpenChannel = {
      mode: 'sandbox',
      origin: ORIGIN,
      transport: { name: 'mock', send } as unknown as ReminderTransport,
    };
    const round = () => sendMessageMails(organizationId, channel, { client, now });
    expect(await round()).toEqual({ considered: 1, sent: 1 });
    expect(await round()).toEqual({ considered: 0, sent: 0 });
    expect(send).not.toHaveBeenCalled();
    const [mail] = await client.emailDelivery.findMany({ where: { organizationId } });
    expect(mail).toMatchObject({ kind: 'MESSAGE', status: 'RECORDED', recipient: alex.email });
    expect((await o.thread(jordan, alex))!.people[0].mail).toMatchObject({
      state: 'kept',
      id: mail.id,
    });
  });

  check('leave with the next round when they could not leave before', async (o, client) => {
    const { jordan, alex, organizationId } = o;
    await o.write(jordan, [alex], 'Hello');
    await sendLeftMessageMails({
      client,
      now,
      env: { ROCKETRENTAL_SANDBOX: 'true', PORT: '3999' },
    });
    const [mail] = await client.emailDelivery.findMany({ where: { organizationId } });
    expect(mail).toMatchObject({ kind: 'MESSAGE', recipient: alex.email });
    expect(mail.html).toContain(`http://localhost:3999/messages?with=${alex.id}`);
  });
});
