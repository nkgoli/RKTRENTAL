import type { Prisma, PrismaClient } from '@prisma/client';
import { db } from '@/lib/db/client';
import type { AuthSession } from '@/lib/auth/session';
import { sessionChannel, type MailChannel } from '@/lib/mail/channel';
import type { MailKind } from '@/lib/mail/send';
import { ADDRESS_FAULTS, mailStatus, type MailStatus } from '@/lib/mail/status';
import { NOTICE_KINDS } from './kinds';
import { noticeSettings } from './settings';

/** Those that can be turned off, and what a tenant is told about their own autopay. */
const SENT_KINDS = [...NOTICE_KINDS, 'AUTOPAY'] as const satisfies MailKind[];
export type SentKind = (typeof SENT_KINDS)[number];

export type SentNotice = {
  kind: SentKind;
  subject: string;
  recipient: string;
  /** Whoever has the address today. */
  tenant: { id: string; name: string } | null;
  mail: MailStatus;
};

/** The automatic emails of an organization. Before they could be sent, they were only noted down. */
const ofThem = (organizationId: string): Prisma.EmailDeliveryWhereInput => ({
  organizationId,
  kind: { in: [...SENT_KINDS] },
  OR: [{ status: { not: 'RECORDED' } }, { html: { not: null } }],
});

export const countNotices = (organizationId: string, client: PrismaClient = db) =>
  client.emailDelivery.count({ where: ofThem(organizationId) });

/** Whoever has these addresses today. */
async function holders(organizationId: string, emails: string[], client: PrismaClient) {
  const tenants = await client.tenant.findMany({
    where: {
      organizationId,
      OR: emails.map((email) => ({ email: { equals: email, mode: 'insensitive' as const } })),
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: { id: true, name: true, email: true },
  });
  return (recipient: string) => {
    const tenant = tenants.find(({ email }) => email?.toLowerCase() === recipient);
    return tenant ? { id: tenant.id, name: tenant.name } : null;
  };
}

/** What went out, the latest first. */
export async function listNotices(
  organizationId: string,
  { skip, take }: { skip: number; take: number },
  client: PrismaClient = db,
): Promise<SentNotice[]> {
  const rows = await client.emailDelivery.findMany({
    where: ofThem(organizationId),
    orderBy: [{ sentAt: 'desc' }, { id: 'desc' }],
    skip,
    take,
    select: {
      id: true,
      kind: true,
      subject: true,
      recipient: true,
      status: true,
      errorCode: true,
      sentAt: true,
    },
  });
  const holder = await holders(
    organizationId,
    rows.map(({ recipient }) => recipient),
    client,
  );
  return rows.map((row) => ({
    kind: row.kind as SentKind,
    subject: row.subject,
    recipient: row.recipient,
    tenant: holder(row.recipient),
    mail: mailStatus(row),
  }));
}

const DAY = 86_400_000;
/** Rent is asked for once a month: an address without trouble for longer is in order, or unused. */
const REFUSED_MS = 31 * DAY;
/** What is due is tried every hour. After two days without a failure, nothing is waiting any more. */
const FAILING_MS = 2 * DAY;

/** Why automatic emails don't get out at the moment, or whom they don't reach. Null when all is well. */
export async function noticeTrouble(
  organizationId: string,
  channel: MailChannel,
  client: PrismaClient = db,
  now = new Date(),
): Promise<string | null> {
  if (channel.mode === 'off') return channel.reason;
  if (channel.mode === 'sandbox') return null;
  const rows = await client.emailDelivery.findMany({
    where: {
      organizationId,
      // Any email that arrived shows that its address, and the mail server, are in order.
      OR: [{ kind: { in: [...SENT_KINDS] }, status: { not: 'RECORDED' } }, { status: 'ACCEPTED' }],
      sentAt: { gte: new Date(now.getTime() - REFUSED_MS) },
    },
    orderBy: [{ sentAt: 'desc' }, { id: 'desc' }],
    distinct: ['recipient'],
    select: { id: true, recipient: true, status: true, errorCode: true, sentAt: true },
  });
  // The address of one tenant says nothing about the emails to the others.
  const refused = rows.filter(
    ({ status, errorCode }) => status === 'FAILED' && ADDRESS_FAULTS.includes(errorCode ?? ''),
  );
  const last = rows.find((row) => !refused.includes(row));
  const recent = last && last.sentAt.getTime() > now.getTime() - FAILING_MS;
  const { state, problem } = recent ? mailStatus(last) : {};
  if (state === 'failed') return problem ?? 'The last email failed.';
  if (state === 'unsure') return 'The last email may not have arrived.';
  if (!refused.length) return null;
  const holder = await holders(
    organizationId,
    refused.map(({ recipient }) => recipient),
    client,
  );
  // An address that nobody has any more has been put right.
  const names = refused.flatMap(({ recipient }) => holder(recipient)?.name ?? []);
  if (names.length < 2) return names.length ? `The email to ${names[0]} failed.` : null;
  return `The emails to ${names.length} tenants failed.`;
}

/** The same for the manager who is asking. There is no trouble with emails that are turned off. */
export async function emailTrouble(
  session: Pick<AuthSession, 'organizationId'>,
): Promise<string | null> {
  const on = await noticeSettings(session.organizationId);
  return Object.keys(on).length
    ? noticeTrouble(session.organizationId, await sessionChannel(session))
    : null;
}
