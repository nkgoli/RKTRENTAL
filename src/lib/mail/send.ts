import { Prisma, type EmailDelivery, type PrismaClient } from '@prisma/client';
import { db } from '@/lib/db/client';
import { validEmail } from '@/lib/notifications/reminder-content';
import {
  boundedSend,
  reminderTransport,
  type ReminderTransport,
} from '@/lib/notifications/reminder-transport';
import { mailHtml, mailSubject, mailText, type MailContent } from './layout';

/** Emails about accounts and leases. Rent and repair notices are in `notifications/messages`. */
export type MailKind = 'PASSWORD_RESET' | 'ACCOUNT_INVITE' | 'LEASE_SIGN' | 'LEASE_SIGNED' | 'TEST';
/** These can carry a link into somebody's account, so they are never part of a shared history. */
export const PRIVATE_KINDS: MailKind[] = ['PASSWORD_RESET', 'ACCOUNT_INVITE', 'LEASE_SIGN'];

export type OutgoingMail = {
  organizationId: string;
  /** What it is about. The same key goes to the same person once. */
  eventKey: string;
  kind: MailKind;
  recipient: string;
  content: MailContent;
  /** Where an answer goes: whoever sent the lease or the invite. */
  replyTo?: string;
};
export type MailOptions = {
  client?: PrismaClient;
  env?: Record<string, string | undefined>;
  transport?: ReminderTransport;
};

/**
 * Sends one email and keeps what became of it. A sandbox sends nothing: it keeps the email instead,
 * private link included, so it can be looked at. Throws when no mail server is set up.
 */
export async function sendMail(
  { content, replyTo, ...mail }: OutgoingMail,
  { client = db, env = process.env, transport: given }: MailOptions = {},
): Promise<EmailDelivery> {
  const transport = given ?? (await reminderTransport(mail.organizationId, 'EMAIL', client, env));
  const live = transport.name !== 'mock';
  const subject = mailSubject(content);
  const html = mailHtml(content);
  let row: EmailDelivery;
  try {
    // Stored first: if this stops halfway, the email shows as unconfirmed and is not sent twice.
    row = await client.emailDelivery.create({
      data: {
        ...mail,
        subject,
        body: mailText(content, { keepLink: !live }),
        provider: transport.name,
        ...(live ? { status: 'SENDING' } : { html, finishedAt: new Date() }),
      },
    });
  } catch (error) {
    if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002')
      throw error;
    const { organizationId, eventKey, recipient } = mail;
    return client.emailDelivery.findUniqueOrThrow({
      where: { organizationId_eventKey_recipient: { organizationId, eventKey, recipient } },
    });
  }
  if (!live) return row;
  const result = validEmail(mail.recipient)
    ? await boundedSend(transport, {
        id: row.id,
        recipient: mail.recipient,
        subject,
        body: mailText(content),
        html,
        senderName: content.from,
        replyTo,
      })
    : { status: 'FAILED' as const, errorCode: 'INVALID_ADDRESS' };
  return client.emailDelivery.update({
    where: { id: row.id },
    data: {
      status:
        result.status === 'FAILED'
          ? 'FAILED'
          : ['ACCEPTED', 'DELIVERED'].includes(result.status)
            ? 'ACCEPTED'
            : 'UNCERTAIN',
      providerId: result.providerId,
      errorCode: result.errorCode,
      finishedAt: new Date(),
    },
  });
}
