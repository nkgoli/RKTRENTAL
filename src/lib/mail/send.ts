import { Prisma, type EmailDelivery, type PrismaClient } from '@prisma/client';
import { loadCompany } from '@/lib/company/load';
import { db } from '@/lib/db/client';
import type { NoticeKind } from '@/lib/notifications/kinds';
import { validEmail } from '@/lib/notifications/reminder-content';
import {
  boundedSend,
  reminderTransport,
  type ReminderTransport,
} from '@/lib/notifications/reminder-transport';
import { mailHtml, mailSubject, mailText, signedBy, type MailContent } from './layout';

export type MailKind =
  | 'PASSWORD_RESET'
  | 'EMAIL_CODE'
  | 'LOGIN_CHANGED'
  | 'ACCOUNT_INVITE'
  | 'LEASE_SIGN'
  | 'LEASE_SIGNED'
  | 'RENEWAL_OFFER'
  | 'LISTING_QUESTION'
  | 'APPLICATION'
  | 'DECLINE'
  | 'CONDITION'
  | 'DEPOSIT'
  | 'AUTOPAY'
  | 'MESSAGE'
  | 'REPAIR'
  | 'RULE'
  | 'TEST'
  | NoticeKind;
/** These are about how somebody gets into their account, so they are never part of a shared history. */
export const PRIVATE_KINDS: MailKind[] = [
  'PASSWORD_RESET',
  'EMAIL_CODE',
  'LOGIN_CHANGED',
  'ACCOUNT_INVITE',
  'LEASE_SIGN',
];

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
  /** Tries one that never left again. Without it, whatever became of the first attempt is the answer. */
  again?: boolean;
};

/** It failed, or was only kept while this was a sandbox. In live use, both can still go out. */
export const neverLeft = ({ status }: Pick<EmailDelivery, 'status'>) =>
  status === 'FAILED' || status === 'RECORDED';

/**
 * Sends one email and keeps what became of it. A sandbox sends nothing: it keeps the email instead,
 * private link included, so it can be looked at. Throws when no mail server is set up.
 */
export async function sendMail(
  { content: written, replyTo, ...mail }: OutgoingMail,
  { client = db, env = process.env, transport: given, again = false }: MailOptions = {},
): Promise<EmailDelivery> {
  const transport = given ?? (await reminderTransport(mail.organizationId, 'EMAIL', client, env));
  const live = transport.name !== 'mock';
  const company = await loadCompany(mail.organizationId, client);
  const content = signedBy(written, company, env.ROCKETRENTAL_APP_URL || written.action?.url);
  const subject = mailSubject(content);
  const html = mailHtml(content);
  const data = {
    ...mail,
    subject,
    body: mailText(content, { keepLink: !live }),
    provider: transport.name,
    ...(live ? { status: 'SENDING', html: null } : { html, finishedAt: new Date() }),
  };
  let row: EmailDelivery;
  try {
    // Stored first: if this stops halfway, the email shows as unconfirmed and is not sent twice.
    row = await client.emailDelivery.create({ data });
  } catch (error) {
    if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002')
      throw error;
    const { organizationId, eventKey, recipient } = mail;
    const earlier = await client.emailDelivery.findUniqueOrThrow({
      where: { organizationId_eventKey_recipient: { organizationId, eventKey, recipient } },
    });
    if (!again || !live || !neverLeft(earlier)) return earlier;
    // Of two servers that try at once, one gets it.
    const { count } = await client.emailDelivery.updateMany({
      where: { id: earlier.id, status: earlier.status, sentAt: earlier.sentAt },
      data: { ...data, sentAt: new Date(), errorCode: null, finishedAt: null },
    });
    if (!count) return earlier;
    row = earlier;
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
