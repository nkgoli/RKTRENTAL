import type { PrismaClient } from '@prisma/client';
import type { AuthSession } from '@/lib/auth/session';
import { db } from '@/lib/db/client';
import { sendDueMails, type DueMail, type MailRun } from '@/lib/mail/batch';
import type { OpenChannel } from '@/lib/mail/channel';
import { ruleMail, type RuleMail } from '@/lib/mail/messages';
import { forEachLandlord, NEWS_MS, sendAfterwards } from '@/lib/mail/news';
import { teamOf } from '@/lib/mail/team';
import { noticeRecipients } from '@/lib/notifications/notices';
import { UNDO_MS } from '@/lib/notifications/run';
import { rulePath } from './core';
import {
  countsFor,
  isUntold,
  rentedHomes,
  ruleRow,
  type Rented,
  type Renter,
  type RuleRow,
} from './counts';
import { addressOf, heardFrom, mailKey, mailKeys, mailRow, type Heard } from './told';

/**
 * Emails about house rules. They leave a minute after a rule was saved, so that it can still be
 * undone. Each tenant is told what they don't know: a rule, what it says now, or that it is gone.
 */

type Theirs = { home: Rented; renter: Renter };

/** Of somebody's homes, those that a rule is for, or was before it was removed. */
const under = (rule: RuleRow, theirs: readonly Theirs[]) =>
  theirs.filter(({ home }) => countsFor({ ...rule, removedAt: null }, home));

/** What somebody at an address is to be told of a rule, going by what they last heard. */
function newsFor(
  rule: RuleRow,
  theirs: readonly Theirs[],
  heard: Heard | undefined,
): RuleMail['what'] | null {
  const { version, noticedAt, removedAt, createdAt } = rule;
  const knows = heard && !heard.gone ? heard : null;
  const own = under(rule, theirs);
  if (removedAt) return knows && own.length ? 'removed' : null;
  if (!own.length)
    // It has moved to another place since, and they haven't.
    return knows && knows.version < version && theirs.some(({ renter }) => renter.since <= knows.at)
      ? 'removed'
      : null;
  const untold = own.filter(({ renter }) => isUntold(renter, rule));
  // Whoever came later wasn't among those who were to be told.
  if (!untold.some(({ renter }) => renter.since <= noticedAt!)) return null;
  if (knows) return knows.version < version ? 'changed' : null;
  // They have read an earlier one when they signed.
  if (untold.some(({ renter: { signedAt } }) => signedAt && signedAt > createdAt)) return 'changed';
  return untold.some(({ renter }) => renter.since <= createdAt) ? 'new' : 'here';
}

/** Tells everybody what they don't know yet. Running it again, or twice at once, tells nobody twice. */
export async function sendRuleMails(
  organizationId: string,
  channel: OpenChannel,
  {
    client = db,
    now = new Date(),
    only,
  }: { client?: PrismaClient; now?: Date; only?: readonly string[] } = {},
): Promise<MailRun> {
  const live = channel.mode === 'live';
  const found = await client.houseRule.findMany({
    where: {
      organizationId,
      ...(only && { id: { in: [...only] } }),
      noticedAt: {
        gt: new Date(now.getTime() - NEWS_MS),
        ...(live && { lte: new Date(now.getTime() - UNDO_MS) }),
      },
    },
    orderBy: [{ noticedAt: 'asc' }, { id: 'asc' }],
    select: { ...ruleRow, property: { select: { name: true } } },
  });
  // One that was removed or changed without a word is none that anybody waits for.
  const rules = found.filter(({ removedAt, noticedAt, told, version }) =>
    removedAt ? noticedAt! >= removedAt : told === version,
  );
  if (!rules.length) return { considered: 0, sent: 0 };
  const [organization, team, homes, rows] = await Promise.all([
    client.organization.findUniqueOrThrow({
      where: { id: organizationId },
      select: { name: true, email: true },
    }),
    teamOf(organizationId, client),
    rentedHomes(client, organizationId, now),
    client.emailDelivery.findMany({
      where: { organizationId, eventKey: { in: rules.flatMap(mailKeys) } },
      select: mailRow,
    }),
  ]);
  const heard = heardFrom(rows, live);
  const everybody: Theirs[] = homes.flatMap((home) =>
    home.tenants.map((renter) => ({ home, renter })),
  );
  const readers = noticeRecipients(everybody.map(({ renter }) => renter)).map((reader) => ({
    ...reader,
    theirs: everybody.filter(({ renter }) => addressOf(renter) === reader.email),
  }));
  const replyTo = organization.email ?? team.find(({ role }) => role === 'MANAGER')?.email;

  const mails: DueMail[] = rules.flatMap((rule) => {
    const { id, title, text, version, startsOn, property, files } = rule;
    return readers.flatMap(({ name, email, login, theirs }): DueMail[] => {
      const what = newsFor(rule, theirs, heard(id, email));
      if (!what) return [];
      const own = under(rule, theirs)[0]?.home;
      const homes = new Set(theirs.map(({ home }) => home.home));
      return [
        {
          kind: 'RULE',
          eventKey: mailKey(id, version, what === 'removed'),
          recipient: email,
          replyTo,
          content: () =>
            ruleMail({
              what,
              title,
              text: text.split(/\n+/).filter(Boolean),
              startsOn,
              where: rule.leaseId ? own?.home : (property?.name ?? 'All homes'),
              files: files.map((file) => file.name),
              path: rulePath(id, homes.size > 1 ? own?.id : undefined),
              name,
              from: organization.name,
              origin: login ? channel.origin : null,
            }),
        },
      ];
    });
  });
  return sendDueMails(organizationId, channel, mails, client);
}

/** Once whoever saved it has their answer. */
export const ruleSaved = (session: Pick<AuthSession, 'organizationId'>, id: string): void =>
  sendAfterwards(session, 'Email about a house rule', (organizationId, channel) =>
    sendRuleMails(organizationId, channel, { only: [id] }),
  );

/** What couldn't be sent when it was saved. */
export async function sendLeftRuleMails({
  client = db,
  env = process.env,
  now = new Date(),
}: { client?: PrismaClient; env?: Record<string, string | undefined>; now?: Date } = {}) {
  const landlords = await client.houseRule.findMany({
    where: { noticedAt: { gt: new Date(now.getTime() - NEWS_MS) } },
    distinct: ['organizationId'],
    orderBy: { organizationId: 'asc' },
    select: { organizationId: true },
  });
  await forEachLandlord(
    'Emails about house rules',
    landlords.map(({ organizationId }) => organizationId),
    { client, env },
    (organizationId, channel) => sendRuleMails(organizationId, channel, { client, now }),
  );
}
