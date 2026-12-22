import { Prisma, type PrismaClient } from '@prisma/client';
import { describe, expect, it, vi } from 'vitest';
import { MailPaceError, nextKey } from '@/lib/mail/pace';
import { sendMail, type OutgoingMail } from '@/lib/mail/send';
import { mailProblem, mailStatus } from '@/lib/mail/status';
import { sendTestEmail } from '@/lib/mail/test-email';
import type { TransportMessage, TransportResult } from '@/lib/notifications/reminder-transport';

const mail: OutgoingMail = {
  organizationId: 'org',
  eventKey: 'lease-sign:lease:agreement:party',
  kind: 'LEASE_SIGN',
  recipient: 'alex@example.test',
  replyTo: 'jordan@example.test',
  content: {
    subject: 'Your lease is ready to sign',
    heading: 'Your lease is ready to sign',
    name: 'Alex',
    text: ['Jordan sent you your lease.'],
    action: {
      label: 'Review and sign',
      url: 'https://rentals.example/welcome/secret',
      private: true,
    },
    from: 'Harbor Homes',
  },
};

/** Keeps the row the way the database would, and what it held when the email left. */
function outbox() {
  let row: Record<string, unknown> = {};
  const client = {
    emailDelivery: {
      create: vi.fn(async ({ data }) => (row = { id: 'mail', status: 'RECORDED', ...data })),
      update: vi.fn(async ({ data }) => (row = { ...row, ...data })),
      findUniqueOrThrow: vi.fn(async () => ({ id: 'earlier' })),
    },
  };
  return { client: client as unknown as PrismaClient, calls: client.emailDelivery, row: () => row };
}
const server = (result: TransportResult | Error) => {
  const send = vi.fn<(message: TransportMessage) => Promise<TransportResult>>(async () => {
    if (result instanceof Error) throw result;
    return result;
  });
  return { name: 'smtp', send };
};

describe('sending an email', () => {
  it('keeps a sandbox email whole and sends nothing', async () => {
    const { client, calls, row } = outbox();
    const transport = { name: 'mock', send: vi.fn() };
    const sent = await sendMail(mail, { client, transport });
    expect(transport.send).not.toHaveBeenCalled();
    expect(calls.update).not.toHaveBeenCalled();
    expect(row()).toMatchObject({ provider: 'mock', finishedAt: expect.any(Date) });
    expect(row().body).toContain('https://rentals.example/welcome/secret');
    expect(row().html).toContain('https://rentals.example/welcome/secret');
    expect(mailStatus({ ...sent, sentAt: new Date(0) }).state).toBe('kept');
  });

  it('sends the private link and never keeps it', async () => {
    const { client, calls, row } = outbox();
    const transport = server({ status: 'ACCEPTED', providerId: '<id>' });
    await sendMail(mail, { client, transport });
    // Stored before it leaves: one that stops halfway is not sent twice.
    expect(calls.create.mock.calls[0]![0].data).toMatchObject({ status: 'SENDING' });
    expect(calls.create.mock.invocationCallOrder[0]).toBeLessThan(
      transport.send.mock.invocationCallOrder[0]!,
    );
    const left = transport.send.mock.calls[0]![0];
    expect(left).toMatchObject({
      id: 'mail',
      recipient: 'alex@example.test',
      senderName: 'Harbor Homes',
      replyTo: 'jordan@example.test',
    });
    expect(left.body).toContain('/welcome/secret');
    expect(left.html).toContain('/welcome/secret');
    expect(row()).toMatchObject({ status: 'ACCEPTED', providerId: '<id>' });
    expect(JSON.stringify(row())).not.toContain('secret');
    expect(row().html).toBeNull();
  });

  it.each([
    [{ status: 'DELIVERED' } as const, 'ACCEPTED', 'sent'],
    [{ status: 'FAILED', errorCode: 'SMTP_REJECTED' } as const, 'FAILED', 'failed'],
    [{ status: 'UNCERTAIN' } as const, 'UNCERTAIN', 'unsure'],
    [new Error('connection lost'), 'UNCERTAIN', 'unsure'],
  ])('tells what became of it: %o', async (result, status, state) => {
    const { client, row } = outbox();
    const sent = await sendMail(mail, { client, transport: server(result) });
    expect(row().status).toBe(status);
    expect(mailStatus({ ...sent, sentAt: new Date(0) }).state).toBe(state);
  });

  it('gives no address it cannot use to the mail server', async () => {
    const { client, row } = outbox();
    const transport = server({ status: 'ACCEPTED' });
    await sendMail({ ...mail, recipient: 'a@x.test, b@x.test' }, { client, transport });
    expect(transport.send).not.toHaveBeenCalled();
    expect(row()).toMatchObject({ status: 'FAILED', errorCode: 'INVALID_ADDRESS' });
  });

  it('answers a repeat with the email that already went out', async () => {
    const { client, calls } = outbox();
    calls.create.mockRejectedValueOnce(
      new Prisma.PrismaClientKnownRequestError('Unique constraint', {
        code: 'P2002',
        clientVersion: 'test',
      }),
    );
    const transport = server({ status: 'ACCEPTED' });
    expect(await sendMail(mail, { client, transport })).toEqual({ id: 'earlier' });
    expect(transport.send).not.toHaveBeenCalled();
    calls.create.mockRejectedValueOnce(new Error('database down'));
    await expect(sendMail(mail, { client, transport })).rejects.toThrow('database down');
  });

  it('tries one that never left again only when it is told to, and once', async () => {
    const taken = () =>
      new Prisma.PrismaClientKnownRequestError('Unique constraint', {
        code: 'P2002',
        clientVersion: 'test',
      });
    const earlier = { id: 'mail', status: 'FAILED', sentAt: new Date(0), errorCode: 'SMTP_ERROR' };
    const attempt = async (over: Partial<typeof earlier>, again: boolean, count = 1) => {
      const { client, calls, row } = outbox();
      const updateMany = vi.fn(async () => ({ count }));
      Object.assign(calls, { updateMany });
      calls.create.mockRejectedValue(taken());
      calls.findUniqueOrThrow.mockResolvedValue({ ...earlier, ...over });
      const transport = server({ status: 'ACCEPTED' });
      await sendMail(mail, { client, transport, again });
      return { sent: transport.send.mock.calls.length, updateMany, row };
    };
    expect((await attempt({}, false)).sent).toBe(0);
    for (const status of ['ACCEPTED', 'UNCERTAIN', 'SENDING'])
      expect((await attempt({ status }, true)).sent).toBe(0);
    const second = await attempt({}, true);
    expect(second.sent).toBe(1);
    expect(second.row()).toMatchObject({ status: 'ACCEPTED' });
    // It starts over: what it says may have changed, and the old error is gone.
    expect(second.updateMany).toHaveBeenCalledWith({
      where: { id: 'mail', status: 'FAILED', sentAt: new Date(0) },
      data: expect.objectContaining({
        status: 'SENDING',
        errorCode: null,
        subject: mail.content.subject,
      }),
    });
    // Another server was faster.
    expect((await attempt({}, true, 0)).sent).toBe(0);
    // Only kept while this was a sandbox: it goes out now, and its private link is not kept any more.
    expect((await attempt({ status: 'RECORDED' }, false)).sent).toBe(0);
    const kept = await attempt({ status: 'RECORDED' }, true);
    expect(kept.sent).toBe(1);
    expect(kept.updateMany).toHaveBeenCalledWith({
      where: { id: 'mail', status: 'RECORDED', sentAt: new Date(0) },
      data: expect.objectContaining({ status: 'SENDING', html: null, provider: 'smtp' }),
    });
  });

  it('is unconfirmed when nothing ever came back', () => {
    expect(mailStatus({ id: 'mail', status: 'SENDING', sentAt: new Date(0) }).state).toBe('unsure');
  });

  it('puts what went wrong in words', () => {
    const became = (status: string, errorCode: string | null = null) =>
      mailProblem(mailStatus({ id: 'mail', status, errorCode, sentAt: new Date(0) }), 'Alex');
    expect(became('ACCEPTED')).toBeNull();
    expect(became('RECORDED')).toBeNull();
    expect(became('FAILED', 'SMTP_UNREACHABLE')).toBe(
      'The email to Alex failed. The mail server can’t be reached.',
    );
    // A code without words of its own is no use to anybody.
    expect(became('FAILED', 'SMTP_ERROR')).toBe('The email to Alex failed.');
    expect(became('UNCERTAIN', 'SMTP_ERROR')).toBe('The email to Alex may not have arrived.');
    expect(mailProblem(null, 'Alex')).toBe('The email to Alex failed.');
  });
});

it('sends a manager an email of their own to try it out, at most once a minute', async () => {
  const { client, calls, row } = outbox();
  const earlier: { status: string; sentAt: Date }[] = [];
  Object.assign(calls, { findMany: vi.fn(async () => earlier) });
  Object.assign(client, {
    organization: { findUniqueOrThrow: vi.fn(async () => ({ name: 'Harbor Homes' })) },
  });
  const transport = server({ status: 'ACCEPTED' });
  const channel = { mode: 'live', origin: 'https://rentals.example', transport } as const;
  const jordan = {
    organizationId: 'org',
    subjectId: 'jordan',
    name: 'Jordan',
    email: 'jordan@example.test',
  };
  await sendTestEmail(jordan, channel, { client });
  expect(row()).toMatchObject({ kind: 'TEST', recipient: 'jordan@example.test' });
  expect(transport.send.mock.calls[0]![0].body).toContain('https://rentals.example');
  earlier.push({ status: 'ACCEPTED', sentAt: new Date() });
  await expect(sendTestEmail(jordan, channel, { client })).rejects.toThrow(MailPaceError);
  expect(transport.send).toHaveBeenCalledTimes(1);
});

describe('sending it again', () => {
  const now = Date.UTC(2026, 11, 22, 12);
  const about = 'account-invite:user';
  const sent = (...ago: (number | [number, string])[]) => {
    const findMany = vi.fn<(query: unknown) => Promise<{ status: string; sentAt: Date }[]>>(
      async () =>
        ago.map((entry) => {
          const [seconds, status] = Array.isArray(entry) ? entry : [entry, 'ACCEPTED'];
          return { status, sentAt: new Date(now - seconds * 1000) };
        }),
    );
    const client = { emailDelivery: { findMany } } as unknown as PrismaClient;
    const again = (at = now) => nextKey(client, 'org', about, 'alex@example.test', at);
    return { again, findMany };
  };

  it('waits a minute after one that left', async () => {
    await expect(sent(59).again()).rejects.toThrow(
      new MailPaceError('Just sent. Try again in a minute.'),
    );
    await expect(sent([5, 'FAILED'], 30).again()).rejects.toThrow(MailPaceError);
    await expect(sent([5, 'SENDING']).again()).rejects.toThrow(MailPaceError);
    await expect(sent(60).again()).resolves.toContain(about);
  });

  it('stops after ten in a day', async () => {
    const hourly = Array.from({ length: 9 }, (_, hour) => (hour + 1) * 3600);
    await expect(sent(...hourly).again()).resolves.toContain(about);
    await expect(sent(...hourly, 36_000).again()).rejects.toThrow('Sent 10 times today.');
  });

  it('tries one that failed again at once, as often as it takes', async () => {
    const failed = Array.from({ length: 12 }, (): [number, string] => [5, 'FAILED']);
    const keys = await Promise.all([0, 1, 2, 12].map((n) => sent(...failed.slice(0, n)).again()));
    // Each try is an email of its own.
    expect(new Set(keys).size).toBe(4);
  });

  it('counts by person: somebody else’s address starts over', async () => {
    const { again, findMany } = sent();
    await again();
    expect(findMany.mock.calls[0]![0]).toMatchObject({
      where: {
        organizationId: 'org',
        eventKey: { startsWith: about },
        recipient: 'alex@example.test',
        sentAt: { gt: new Date(now - 86_400_000) },
      },
    });
  });

  it('takes two presses at once for one, and another day’s for a new one', async () => {
    const { again } = sent(3600);
    expect(await again()).toBe(await again(now + 59_999));
    expect(await again()).not.toBe(await again(now + 2 * 86_400_000));
  });
});
