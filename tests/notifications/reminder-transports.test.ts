import { describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '@prisma/client';
import { validEmail } from '@/lib/notifications/reminder-content';
import {
  boundedSend,
  neutralMail,
  reminderTransport,
  SmtpReminderTransport,
  TwilioReminderTransport,
} from '@/lib/notifications/reminder-transport';

const message = {
  id: 'synthetic-attempt',
  recipient: 'synthetic@example.invalid',
  subject: 'Reminder',
  body: 'Synthetic content',
};
describe('mocked reminder transport contracts', () => {
  it('accepts only one bare mailbox and rejects address-list/header injection', () => {
    expect(validEmail('tenant+test@example.invalid')).toBe(true);
    for (const value of [
      'a@example.invalid,b@example.invalid',
      'a@example.invalid; b@example.invalid',
      'Display <a@example.invalid>',
      'a@example.invalid\r\nBcc:b@example.invalid',
      'a..b@example.invalid',
    ])
      expect(validEmail(value)).toBe(false);
  });
  it('submits a single plain-text SMTP message with a stable Message-ID and records acceptance only', async () => {
    const sendMail = vi.fn(async () => ({
      accepted: [message.recipient],
      messageId: '<synthetic-id>',
    }));
    const smtp = new SmtpReminderTransport(
      { sendMail } as unknown as ConstructorParameters<typeof SmtpReminderTransport>[0],
      'manager@example.invalid',
    );
    expect(await smtp.send(message)).toEqual({ status: 'ACCEPTED', providerId: '<synthetic-id>' });
    expect(sendMail).toHaveBeenCalledWith(
      expect.objectContaining({
        to: message.recipient,
        text: message.body,
        messageId: '<reminder-synthetic-attempt@example.invalid>',
        disableFileAccess: true,
        disableUrlAccess: true,
      }),
    );
  });

  it('adds the layout, who it comes from and where answers go when an email has them', async () => {
    const sendMail = vi.fn<(mail: Record<string, unknown>) => Promise<object>>(async () => ({
      accepted: [message.recipient],
      messageId: '<synthetic-id>',
    }));
    const smtp = new SmtpReminderTransport(
      { sendMail } as unknown as ConstructorParameters<typeof SmtpReminderTransport>[0],
      'office@example.invalid',
    );
    await smtp.send({
      ...message,
      html: '<p>Synthetic content</p>',
      senderName: 'Harbor Homes',
      replyTo: 'manager@example.invalid',
    });
    expect(sendMail.mock.calls[0]![0]).toMatchObject({
      from: { name: 'Harbor Homes', address: 'office@example.invalid' },
      replyTo: 'manager@example.invalid',
      text: message.body,
      html: '<p>Synthetic content</p>',
    });
    await smtp.send(message);
    expect(sendMail.mock.calls[1]![0]).toMatchObject({ from: 'office@example.invalid' });
    expect(sendMail.mock.calls[1]![0]).not.toHaveProperty('html');
    expect(sendMail.mock.calls[1]![0]).not.toHaveProperty('replyTo');
  });

  // As a real mail server and the mail library put them.
  it.each([
    ['EAUTH', { command: 'AUTH PLAIN', responseCode: 535 }, 'FAILED', 'SMTP_SIGN_IN'],
    ['ETLS', { command: 'STARTTLS', responseCode: 500 }, 'FAILED', 'SMTP_SECURITY'],
    [
      'ESOCKET',
      { command: 'CONN', originalCode: 'UNABLE_TO_VERIFY_LEAF_SIGNATURE' },
      'FAILED',
      'SMTP_SECURITY',
    ],
    ['ESOCKET', { command: 'CONN', originalCode: 'CERT_HAS_EXPIRED' }, 'FAILED', 'SMTP_SECURITY'],
    [
      'ESOCKET',
      { command: 'CONN', originalCode: 'ECONNREFUSED', syscall: 'connect' },
      'FAILED',
      'SMTP_UNREACHABLE',
    ],
    ['EDNS', { command: 'CONN', originalCode: 'ENOTFOUND' }, 'FAILED', 'SMTP_UNREACHABLE'],
    [
      'ETIMEDOUT',
      { command: 'CONN', originalCode: 'CONNECT_TIMEOUT' },
      'FAILED',
      'SMTP_UNREACHABLE',
    ],
    ['EENVELOPE', { command: 'MAIL FROM', responseCode: 553 }, 'FAILED', 'SMTP_SENDER'],
    ['EENVELOPE', { command: 'RCPT TO', responseCode: 550 }, 'FAILED', 'SMTP_RECIPIENT'],
    ['EMESSAGE', { command: 'DATA', responseCode: 554 }, 'FAILED', 'SMTP_ERROR'],
    // "Not now" says nothing about the password, the sender or the recipient.
    ['EAUTH', { command: 'AUTH PLAIN', responseCode: 454 }, 'FAILED', 'SMTP_ERROR'],
    ['EENVELOPE', { command: 'MAIL FROM', responseCode: 421 }, 'FAILED', 'SMTP_ERROR'],
    ['EENVELOPE', { command: 'RCPT TO', responseCode: 450 }, 'FAILED', 'SMTP_ERROR'],
    ['EMESSAGE', { command: 'DATA', responseCode: 451 }, 'FAILED', 'SMTP_ERROR'],
    ['ETLS', { command: 'STARTTLS', responseCode: 454 }, 'FAILED', 'SMTP_SECURITY'],
    ['ECONNECTION', { command: 'CONN' }, 'FAILED', 'SMTP_ERROR'],
    // Lost on the way: the server may have taken the email all the same.
    ['ETIMEDOUT', { command: 'CONN', originalCode: 'SOCKET_TIMEOUT' }, 'UNCERTAIN', 'SMTP_ERROR'],
    [
      'ESOCKET',
      { command: 'CONN', originalCode: 'ECONNRESET', syscall: 'read' },
      'UNCERTAIN',
      'SMTP_ERROR',
    ],
  ])('says where SMTP stopped: %s %o', async (code, details, status, errorCode) => {
    const smtp = new SmtpReminderTransport(
      { sendMail: vi.fn().mockRejectedValue({ code, ...details }) },
      'manager@example.invalid',
    );
    expect(await smtp.send(message)).toEqual({ status, errorCode });
  });

  // Many servers look at the sender only once they hear who the email is for.
  it.each([
    ['550 5.1.1 <alex@example.test>: Recipient address rejected: User unknown', 'SMTP_RECIPIENT'],
    ['550-5.1.1 The email account that you tried to reach does not exist.', 'SMTP_RECIPIENT'],
    ['550 5.2.1 Mailbox disabled', 'SMTP_RECIPIENT'],
    ['550 No such user here', 'SMTP_RECIPIENT'],
    ['550 <sender-relations@example.test>: unknown', 'SMTP_RECIPIENT'],
    ['554 5.7.1 <alex@example.test>: Relay access denied', 'SMTP_SENDER'],
    ['550 #5.7.1 Unable to relay', 'SMTP_SENDER'],
    ['553 5.7.1 Sender address rejected: not owned by user', 'SMTP_SENDER'],
    ['550 5.1.8 Sender address rejected: Domain not found', 'SMTP_SENDER'],
    ['550 relay not permitted', 'SMTP_SENDER'],
    ['554 5.4.5 Daily sending limit exceeded', 'SMTP_ERROR'],
    ['554 5.3.0 Other mail system problem', 'SMTP_ERROR'],
  ])('tells a wrong address from a sender who may not send: %s', async (response, errorCode) => {
    const refusal = {
      code: 'EENVELOPE',
      command: 'RCPT TO',
      responseCode: Number(response.slice(0, 3)),
      response,
    };
    const smtp = new SmtpReminderTransport(
      { sendMail: vi.fn().mockRejectedValue(refusal) },
      'manager@example.invalid',
    );
    expect(await smtp.send(message)).toEqual({ status: 'FAILED', errorCode });
  });

  it('creates Twilio SMS with a signed-callback correlation URL and reconciles delivery separately', async () => {
    const create = vi.fn(async () => ({ sid: `SM${'1'.repeat(32)}`, status: 'queued' }));
    const fetch = vi.fn(async () => ({ sid: `SM${'1'.repeat(32)}`, status: 'delivered' }));
    const messages = Object.assign(
      vi.fn(() => ({ fetch })),
      { create },
    );
    const sms = new TwilioReminderTransport(
      { messages } as unknown as ConstructorParameters<typeof TwilioReminderTransport>[0],
      '+15005550006',
      'https://example.invalid/api/webhooks/notifications/twilio',
    );
    expect((await sms.send({ ...message, recipient: '+15005550007' })).status).toBe('ACCEPTED');
    expect(create).toHaveBeenCalledWith({
      to: '+15005550007',
      from: '+15005550006',
      body: message.body,
      statusCallback:
        'https://example.invalid/api/webhooks/notifications/twilio?attemptId=synthetic-attempt',
    });
    expect((await sms.reconcile(`SM${'1'.repeat(32)}`)).status).toBe('DELIVERED');
    expect(fetch).toHaveBeenCalledOnce();
  });

  it('does not classify a Twilio server timeout as a failed or delivered message', async () => {
    const messages = { create: vi.fn().mockRejectedValue({ status: 504 }) };
    const sms = new TwilioReminderTransport(
      { messages } as unknown as ConstructorParameters<typeof TwilioReminderTransport>[0],
      '+15005550006',
      'https://example.invalid/callback',
    );
    expect(await sms.send(message)).toMatchObject({ status: 'UNCERTAIN' });
    messages.create.mockRejectedValue({ status: 400 });
    expect(await sms.send(message)).toMatchObject({ status: 'FAILED' });
    messages.create.mockRejectedValue({ status: 400, code: 21610 });
    expect(await sms.send(message)).toMatchObject({ status: 'FAILED', errorCode: 'SMS_OPTED_OUT' });
  });

  it('bounds hung sends without retries and catches unknown outcomes', async () => {
    const send = vi.fn(() => new Promise<never>(() => {}));
    expect(await boundedSend({ name: 'mock-hung', send }, message, 5)).toEqual({
      status: 'UNCERTAIN',
      errorCode: 'PROVIDER_TIMEOUT',
    });
    expect(send).toHaveBeenCalledOnce();
    expect(
      (
        await boundedSend(
          {
            name: 'broken',
            send: async () => {
              throw new Error('sensitive provider text');
            },
          },
          message,
        )
      ).status,
    ).toBe('UNCERTAIN');
  });

  it('fails closed with absent configuration and records mock only in sandbox', async () => {
    const findMany = vi.fn(async () => []);
    const client = { providerConnection: { findMany } } as unknown as PrismaClient;
    await expect(reminderTransport('org-a', 'EMAIL', client, {})).rejects.toMatchObject({
      code: 'TRANSPORT_UNCONFIGURED',
    });
    const mock = await reminderTransport('org-a', 'SMS', client, { ROCKETRENTAL_SANDBOX: 'true' });
    expect(await mock.send(message)).toEqual({ status: 'MOCK_RECORDED' });
    expect(findMany).toHaveBeenLastCalledWith({ where: { organizationId: 'org-a', kind: 'SMS' } });
    const live = {
      providerConnection: {
        findMany: async () => [
          {
            provider: 'twilio',
            status: 'CONNECTED',
            settings: { credentialPrefix: 'RR_REMINDER_TEST' },
          },
        ],
      },
    } as unknown as PrismaClient;
    await expect(
      reminderTransport('org-a', 'SMS', live, { ROCKETRENTAL_SANDBOX: 'true' }),
    ).rejects.toMatchObject({ code: 'SANDBOX_LIVE_PROVIDER_BLOCKED' });
    await expect(
      reminderTransport('org-a', 'SMS', live, { REMINDERS_LIVE_ENABLED: 'true' }),
    ).rejects.toMatchObject({ code: 'TRANSPORT_UNCONFIGURED' });
  });

  it('uses the shared mail server for an organization without one of its own', async () => {
    const server = {
      REMINDERS_LIVE_ENABLED: 'true',
      ROCKETRENTAL_SMTP_HOST: 'mail.example.invalid',
      ROCKETRENTAL_SMTP_PORT: '587',
      ROCKETRENTAL_SMTP_USER: 'synthetic-user',
      ROCKETRENTAL_SMTP_PASSWORD: 'synthetic-password',
      ROCKETRENTAL_SMTP_FROM: 'office@example.invalid',
    };
    const connections = (...rows: object[]) =>
      ({ providerConnection: { findMany: async () => rows } }) as unknown as PrismaClient;
    const own = {
      provider: 'smtp',
      status: 'CONNECTED',
      settings: { credentialPrefix: 'RR_REMINDER_TEST' },
    };
    const refused = { code: 'TRANSPORT_UNCONFIGURED' };
    const settings = { provider: 'settings', status: 'CONNECTED' };
    for (const rows of [[], [settings]])
      expect((await reminderTransport('org-a', 'EMAIL', connections(...rows), server)).name).toBe(
        'smtp',
      );
    // Its own server is never swapped for the shared one, and there is no shared SMS account.
    await expect(
      reminderTransport('org-a', 'EMAIL', connections(own), server),
    ).rejects.toMatchObject(refused);
    await expect(reminderTransport('org-a', 'SMS', connections(), server)).rejects.toMatchObject(
      refused,
    );
    // What shows whose an email is goes through the shared one, or says that there is none.
    expect(neutralMail(server)?.name).toBe('smtp');
    expect(neutralMail({ ...server, ROCKETRENTAL_SANDBOX: 'true' })?.name).toBe('mock');
    expect(neutralMail({})).toBeNull();
    for (const wrong of [
      { REMINDERS_LIVE_ENABLED: 'false' },
      { ROCKETRENTAL_SMTP_HOST: '' },
      { ROCKETRENTAL_SMTP_PORT: '25' },
      { ROCKETRENTAL_SMTP_FROM: 'Harbor Homes <office@example.invalid>' },
    ]) {
      const broken = { ...server, ...wrong };
      await expect(
        reminderTransport('org-a', 'EMAIL', connections(), broken),
      ).rejects.toMatchObject(refused);
      expect(neutralMail(broken)).toBeNull();
    }
    // A fault of the app's own isn't a server that is missing.
    const faulty = new Proxy({}, { get: () => expect.fail('broken') });
    expect(() => neutralMail(faulty)).toThrow('broken');
  });
});
