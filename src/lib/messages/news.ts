import type { PrismaClient } from '@prisma/client';
import { may } from '@/lib/auth/areas';
import type { AuthSession } from '@/lib/auth/session';
import { db } from '@/lib/db/client';
import { listText } from '@/lib/lease-create/format';
import { sendDueMails, type DueMail, type MailRun } from '@/lib/mail/batch';
import type { OpenChannel } from '@/lib/mail/channel';
import { messageMail } from '@/lib/mail/messages';
import { forEachLandlord, goesOn, NEWS_MS, sendAfterwards } from '@/lib/mail/news';
import { teamOf, toTell } from '@/lib/mail/team';
import { noticeRecipients } from '@/lib/notifications/notices';
import { validEmail } from '@/lib/notifications/reminder-content';
import { inboxPath } from './core';
import { mailKey, sharedHomes } from './load';

/**
 * Emails about what somebody hasn't read in the app. They leave a minute later: whoever is on the
 * page needs none, and what is written in one go comes in one.
 */

type File = { name: string; kind: string };
type Written = {
  number: number;
  side: 'LANDLORD' | 'TENANT';
  by: string;
  byId: string;
  text: string;
  everyoneAt: string | null;
  createdAt: Date;
  files: File[];
};

/** "2 photos, Lease.pdf" */
export function filesText(files: readonly File[]): string {
  const photos = files.filter(({ kind }) => kind === 'PHOTO').length;
  return [
    ...(photos ? [photos === 1 ? '1 photo' : `${photos} photos`] : []),
    ...files.flatMap(({ kind, name }) => (kind === 'PHOTO' ? [] : name)),
  ].join(', ');
}

/** What several messages say in one email. Whose words they are is said where there are several. */
export function wordsOf(
  messages: readonly Pick<Written, 'by' | 'text' | 'everyoneAt' | 'files'>[],
) {
  const writers = [...new Set(messages.map(({ by }) => by))];
  const [{ everyoneAt }] = messages;
  return {
    by: listText(writers),
    everyoneAt: messages.every((one) => one.everyoneAt === everyoneAt) ? everyoneAt : null,
    text: messages.flatMap(({ by, text }, index) => [
      ...(writers.length > 1 && text && by !== messages[index - 1]?.by ? [`${by}:`] : []),
      ...text.split(/\n+/).filter(Boolean),
    ]),
    files: filesText(messages.flatMap(({ files }) => files)),
  };
}

/** Tells everybody what they haven't read. Running it again, or twice at once, tells nobody twice. */
export async function sendMessageMails(
  organizationId: string,
  channel: OpenChannel,
  {
    client = db,
    now = new Date(),
    only,
  }: { client?: PrismaClient; now?: Date; only?: readonly string[] } = {},
): Promise<MailRun> {
  const live = channel.mode === 'live';
  const conversations = await client.conversation.findMany({
    where: {
      organizationId,
      ...(only && { id: { in: [...only] } }),
      messages: {
        some: { message: { createdAt: { gt: new Date(now.getTime() - NEWS_MS) } } },
      },
    },
    orderBy: { id: 'asc' },
    select: {
      id: true,
      members: true,
      answered: true,
      tenants: {
        orderBy: { tenantId: 'asc' },
        select: {
          seen: true,
          tenant: {
            select: {
              id: true,
              name: true,
              email: true,
              emailRemindersEnabled: true,
              user: {
                select: { email: true, emailNotificationsEnabled: true, passwordHash: true },
              },
            },
          },
        },
      },
      readers: { select: { userId: true, seen: true } },
      messages: {
        where: { message: { createdAt: { gt: new Date(now.getTime() - NEWS_MS) } } },
        orderBy: { number: 'asc' },
        select: {
          number: true,
          message: {
            select: {
              side: true,
              by: true,
              byId: true,
              text: true,
              everyoneAt: true,
              createdAt: true,
              files: { orderBy: { sortOrder: 'asc' }, select: { name: true, kind: true } },
            },
          },
        },
      },
    },
  });
  if (!conversations.length) return { considered: 0, sent: 0 };
  const [organization, team, homes, told, answers] = await Promise.all([
    client.organization.findUniqueOrThrow({
      where: { id: organizationId },
      select: { name: true, email: true },
    }),
    teamOf(organizationId, client),
    sharedHomes(
      organizationId,
      conversations.map(({ members }) => members),
      { client, now },
    ),
    client.emailDelivery.findMany({
      where: {
        organizationId,
        // One that failed is tried again, together with what has been written since.
        status: { notIn: live ? ['FAILED', 'RECORDED'] : ['FAILED'] },
        eventKey: {
          in: conversations.flatMap(({ id, messages }) =>
            messages.map(({ number }) => mailKey(id, number)),
          ),
        },
      },
      select: { eventKey: true, recipient: true },
    }),
    client.conversationMessage.findMany({
      where: {
        OR: conversations.flatMap(({ id, answered }) =>
          answered ? { conversationId: id, number: answered } : [],
        ),
      },
      select: { conversationId: true, message: { select: { byId: true } } },
    }),
  ]);

  /** The newest message that an email has gone out about, by conversation and address. */
  const known = new Map<string, number>();
  for (const { eventKey, recipient } of told) {
    const [, id, number] = eventKey.split(':');
    const place = `${id} ${recipient}`;
    known.set(place, Math.max(known.get(place) ?? 0, Number(number)));
  }

  const mails: DueMail[] = [];
  for (const { id, members, answered, tenants, readers, messages } of conversations) {
    const written = messages.map(({ number, message }): Written => ({ number, ...message }));
    /** What somebody hasn't read or heard of, once it is time to tell them. */
    const news = (side: Written['side'], address: string, seen: number): Written[] => {
      const heardOf = Math.max(seen, known.get(`${id} ${address}`) ?? 0);
      const fresh = written.filter((one) => one.side === side && one.number > heardOf);
      return live && goesOn(fresh, now) ? [] : fresh;
    };
    const mail = (
      fresh: Written[],
      recipient: string,
      rest: Omit<DueMail, 'kind' | 'eventKey' | 'recipient'>,
    ) =>
      mails.push({
        kind: 'MESSAGE',
        eventKey: mailKey(id, fresh.at(-1)!.number),
        recipient,
        ...rest,
      });

    const addressOf = ({ email, user }: (typeof tenants)[number]['tenant']) =>
      (email || user?.email || '').trim().toLowerCase();
    for (const { name, email, login } of noticeRecipients(tenants.map(({ tenant }) => tenant))) {
      // Two with one address read what comes there together.
      const seen = tenants.flatMap((one) => (addressOf(one.tenant) === email ? one.seen : []));
      const fresh = news('LANDLORD', email, Math.max(...seen));
      if (!fresh.length) continue;
      const writer = team.find((one) => one.id === fresh.at(-1)!.byId && may(one, 'LEASING'));
      mail(fresh, email, {
        replyTo:
          writer?.email ?? organization.email ?? team.find(({ role }) => role === 'MANAGER')?.email,
        content: () =>
          messageMail({
            ...wordsOf(fresh),
            name,
            from: organization.name,
            origin: login ? channel.origin : null,
            path: inboxPath('TENANT', members),
          }),
      });
    }

    const first = answers.find(({ conversationId }) => conversationId === id)?.message.byId ?? null;
    for (const { id: userId, name, email } of toTell(team, ['LEASING'], first)) {
      const seen = readers.find((one) => one.userId === userId)?.seen ?? 0;
      // What one of them has answered is no news to the others.
      const fresh = news('TENANT', email, Math.max(seen, answered));
      if (!fresh.length) continue;
      const writers = tenants.filter(({ tenant }) => fresh.some(({ byId }) => byId === tenant.id));
      const answer = writers.length === 1 ? addressOf(writers[0].tenant) : '';
      mail(fresh, email, {
        ...(validEmail(answer) && { replyTo: answer }),
        content: () =>
          messageMail({
            ...wordsOf(fresh),
            name,
            home: homes.get(members)?.name,
            from: organization.name,
            origin: channel.origin,
            path: inboxPath('LANDLORD', members),
          }),
      });
    }
  }
  return sendDueMails(organizationId, channel, mails, client);
}

/** Once whoever wrote has their answer. */
export const messageSent = (
  session: Pick<AuthSession, 'organizationId'>,
  conversations: readonly string[],
): void =>
  sendAfterwards(session, 'Email about a message', (organizationId, channel) =>
    sendMessageMails(organizationId, channel, { only: conversations }),
  );

/** What couldn't be sent when it was written. */
export async function sendLeftMessageMails({
  client = db,
  env = process.env,
  now = new Date(),
}: { client?: PrismaClient; env?: Record<string, string | undefined>; now?: Date } = {}) {
  const landlords = await client.message.findMany({
    where: { createdAt: { gt: new Date(now.getTime() - NEWS_MS) } },
    distinct: ['organizationId'],
    orderBy: { organizationId: 'asc' },
    select: { organizationId: true },
  });
  await forEachLandlord(
    'Emails about messages',
    landlords.map(({ organizationId }) => organizationId),
    { client, env },
    (organizationId, channel) => sendMessageMails(organizationId, channel, { client, now }),
  );
}
