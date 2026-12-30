import type { Prisma, PrismaClient } from '@prisma/client';
import type { AuthSession } from '@/lib/auth/session';
import { may } from '@/lib/auth/areas';
import { db } from '@/lib/db/client';
import { homeName } from '@/lib/homes/plan';
import { sendDueMails, type DueMail, type MailRun } from '@/lib/mail/batch';
import type { OpenChannel } from '@/lib/mail/channel';
import { newRepairMail, repairCommentMail } from '@/lib/mail/messages';
import { forEachLandlord, goesOn, NEWS_MS, sendAfterwards } from '@/lib/mail/news';
import { teamOf, toTell } from '@/lib/mail/team';
import { noticeRecipients } from '@/lib/notifications/notices';
import { validEmail } from '@/lib/notifications/reminder-content';
import { concerns, residences } from './concerns';
import { parseDescription } from './description';
import { priorityLabels } from './editor';

/**
 * Emails about what is written on a repair: a tenant's new one and their comments go to whoever does
 * repairs, the landlord's comments to the tenant.
 */

const WRITTEN = ['CREATED', 'COMMENT'];
const writtenKey = (eventId: string) => `repair-written:${eventId}`;
const paragraphs = (text: string | null) => (text ?? '').split(/\s*\n\s*/).filter(Boolean);

/** Tells everybody what is new to them. Running it again, or twice at once, tells nobody twice. */
export async function sendRepairMails(
  organizationId: string,
  channel: OpenChannel,
  {
    client = db,
    now = new Date(),
    requestId,
  }: { client?: PrismaClient; now?: Date; requestId?: string } = {},
): Promise<MailRun> {
  const live = channel.mode === 'live';
  const since = new Date(now.getTime() - NEWS_MS);
  const requests = await client.maintenanceRequest.findMany({
    where: {
      organizationId,
      id: requestId,
      events: { some: { kind: { in: WRITTEN }, createdAt: { gt: since } } },
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: {
      id: true,
      title: true,
      description: true,
      priority: true,
      ...{ unitId: true, propertyId: true },
      property: { select: { name: true } },
      unit: { select: { number: true, isImplicit: true } },
      tenant: {
        select: {
          name: true,
          email: true,
          emailRemindersEnabled: true,
          user: { select: { email: true, emailNotificationsEnabled: true, passwordHash: true } },
          ...residences,
        },
      },
      _count: { select: { photos: { where: { documentId: { not: null } } } } },
      events: {
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        select: {
          id: true,
          kind: true,
          body: true,
          createdAt: true,
          actor: { select: { id: true, name: true, email: true, role: true } },
        },
      },
    },
  });
  if (!requests.length) return { considered: 0, sent: 0 };
  const [organization, team, told] = await Promise.all([
    client.organization.findUniqueOrThrow({
      where: { id: organizationId },
      select: { name: true, email: true },
    }),
    teamOf(organizationId, client),
    client.emailDelivery.findMany({
      where: {
        organizationId,
        // One that failed is tried again, together with what has been written since.
        status: { notIn: live ? ['FAILED', 'RECORDED'] : ['FAILED'] },
        eventKey: {
          in: requests.flatMap(({ events }) => events.map(({ id }) => writtenKey(id))),
        },
      },
      select: { eventKey: true, recipient: true },
    }),
  ]);
  const heard = new Set(told.map(({ eventKey, recipient }) => `${eventKey} ${recipient}`));

  const mails: DueMail[] = [];
  for (const { id, title, property, unit, tenant, events, ...repair } of requests) {
    type Event = (typeof events)[number];
    const byTenant = ({ actor }: Event) => actor?.role === 'TENANT';
    /** What the others have written since somebody last wrote or did something here, or heard of it. */
    const news = (others: (event: Event) => boolean, kinds: string[], address: string): Event[] => {
      const known = events.findLastIndex(
        (event) => !others(event) || heard.has(`${writtenKey(event.id)} ${address}`),
      );
      const fresh = events
        .slice(known + 1)
        .filter(({ kind, createdAt }) => kinds.includes(kind) && createdAt > since);
      // A new repair doesn't wait for anything.
      const waits = live && fresh[0]?.kind !== 'CREATED' && goesOn(fresh, now);
      return waits ? [] : fresh;
    };
    const home = unit ? homeName({ ...unit, property }) : property.name;
    const about = { title, home, from: organization.name };
    const wordsOf = (fresh: Event[]) => fresh.flatMap(({ body }) => paragraphs(body));

    const last = events.findLast((event) => event.actor && !byTenant(event))?.actor?.id ?? null;
    for (const { name, email } of toTell(team, ['REPAIRS'], last)) {
      const fresh = news(byTenant, WRITTEN, email);
      if (!fresh.length) continue;
      const writer = fresh.at(-1)!.actor!;
      const answer = (tenant?.email || writer.email).trim().toLowerCase();
      const reader = { ...about, name, origin: channel.origin, by: writer.name };
      const path = `/maintenance/${id}/edit`;
      mails.push({
        kind: 'REPAIR',
        eventKey: writtenKey(fresh.at(-1)!.id),
        recipient: email,
        ...(validEmail(answer) && { replyTo: answer }),
        content: () => {
          if (fresh[0].kind !== 'CREATED')
            return repairCommentMail({ ...reader, text: wordsOf(fresh), path });
          const { text, category, where, entry } = parseDescription(repair.description);
          return newRepairMail({
            ...reader,
            ...{ category, where, entry, path },
            text: [...paragraphs(text), ...wordsOf(fresh)],
            urgent: repair.priority === 'URGENT',
            priority: priorityLabels[repair.priority],
            photos: repair._count.photos,
          });
        },
      });
    }

    // Whoever has moved out has nothing to do with it any more.
    if (!tenant || !concerns(tenant, repair, now)) continue;
    for (const { name, email, login } of noticeRecipients([tenant])) {
      const fresh = news((event) => !byTenant(event), ['COMMENT'], email);
      if (!fresh.length) continue;
      const by = fresh.at(-1)!.actor;
      const writer = team.find((one) => one.id === by?.id && may(one, 'REPAIRS'));
      mails.push({
        kind: 'REPAIR',
        eventKey: writtenKey(fresh.at(-1)!.id),
        recipient: email,
        replyTo:
          writer?.email ?? organization.email ?? team.find(({ role }) => role === 'MANAGER')?.email,
        content: () =>
          repairCommentMail({
            ...about,
            name,
            origin: login ? channel.origin : null,
            by: by?.name ?? organization.name,
            text: wordsOf(fresh),
            path: `/repairs#request-${id}`,
          }),
      });
    }
  }
  return sendDueMails(organizationId, channel, mails, client);
}

/**
 * An email goes by the last comment in it. Once that one is deleted, it goes by whatever came before, so
 * that the rest of it isn't sent again.
 */
export async function stillTold(
  tx: Prisma.TransactionClient,
  {
    id,
    organizationId,
    maintenanceRequestId,
  }: { id: string; organizationId: string; maintenanceRequestId: string },
): Promise<void> {
  const events = await tx.maintenanceEvent.findMany({
    where: { organizationId, maintenanceRequestId },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: { id: true },
  });
  const before = events[events.findIndex((event) => event.id === id) - 1];
  if (!before) return;
  const eventKey = writtenKey(before.id);
  // That one may have had an email of its own.
  const own = await tx.emailDelivery.findMany({
    where: { organizationId, eventKey },
    select: { recipient: true },
  });
  await tx.emailDelivery.updateMany({
    where: {
      ...{ organizationId, eventKey: writtenKey(id) },
      recipient: { notIn: own.map(({ recipient }) => recipient) },
    },
    data: { eventKey },
  });
}

/** A new repair is sent at once, a comment when nothing has been added to it for a minute. */
export const repairWritten = (
  session: Pick<AuthSession, 'organizationId'>,
  requestId: string,
  options?: { atOnce: boolean },
): void =>
  sendAfterwards(
    session,
    'Email about a repair',
    (organizationId, channel) => sendRepairMails(organizationId, channel, { requestId }),
    options,
  );

/** What couldn't be sent when it was written. */
export async function sendLeftRepairMails({
  client = db,
  env = process.env,
  now = new Date(),
}: { client?: PrismaClient; env?: Record<string, string | undefined>; now?: Date } = {}) {
  const landlords = await client.maintenanceEvent.findMany({
    where: { kind: { in: WRITTEN }, createdAt: { gt: new Date(now.getTime() - NEWS_MS) } },
    distinct: ['organizationId'],
    orderBy: { organizationId: 'asc' },
    select: { organizationId: true },
  });
  await forEachLandlord(
    'Emails about repairs',
    landlords.map(({ organizationId }) => organizationId),
    { client, env },
    (organizationId, channel) => sendRepairMails(organizationId, channel, { client, now }),
  );
}
