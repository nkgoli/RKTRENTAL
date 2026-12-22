import type { Prisma, PrismaClient } from '@prisma/client';
import { db } from '@/lib/db/client';
import { continuesAfterEnd, isMonthToMonth } from '@/lib/lease-create/lease-terms';
import { nextLeases } from '@/lib/leases/current';
import { formatUsd } from '@/lib/ledger/core';
import { ensureRentCharges, leaseTerms, toLedgerCharge, toLedgerPayment } from '@/lib/ledger/store';
import type { OpenChannel } from '@/lib/mail/channel';
import type { MailContent } from '@/lib/mail/layout';
import { leaseEndMail, rentDueMail, rentLateMail, repairMail } from '@/lib/mail/messages';
import { neverLeft, sendMail } from '@/lib/mail/send';
import { ADDRESS_FAULTS, SERVER_FAULTS } from '@/lib/mail/status';
import { unitLabel } from '@/lib/properties/format';
import type { NoticeKind } from './kinds';
import {
  endsSoon,
  noticeRecipients,
  rentDueSoon,
  rentTurnedLate,
  repairNews,
  type NoticeTenant,
} from './notices';
import { noticeSettings } from './settings';

/** A repair's change waits this long before its email leaves, so that a slip can be put right. */
export const UNDO_MS = 60_000;
/** Older changes of a repair are no longer news. */
const REPAIR_NEWS_MS = 3 * 86_400_000;
/** After so many failures in a row, it is the mail server and not the emails. */
const GIVE_UP = 3;

type Notice = {
  kind: NoticeKind;
  eventKey: string;
  tenants: NoticeTenant[];
  /** Addresses that were told in another way. */
  except?: (email: string) => boolean;
  replyTo?: string;
  content: (reader: { name: string; origin: string | null; from: string }) => MailContent;
};
export type NoticeRun = {
  /** Emails that were due and had not gone out yet. */
  considered: number;
  sent: number;
  /** What stopped it halfway. The rest would have failed as well, and is tried next time. */
  stopped?: string;
};
type RunOptions = {
  client?: PrismaClient;
  now?: Date;
  /** Only the news of one repair. */
  requestId?: string;
};

const tenant = {
  select: {
    name: true,
    email: true,
    emailRemindersEnabled: true,
    user: { select: { email: true, emailNotificationsEnabled: true, passwordHash: true } },
  },
} satisfies Prisma.TenantDefaultArgs;
const home = {
  select: { number: true, isImplicit: true, property: { select: { name: true } } },
} satisfies Prisma.UnitDefaultArgs;

/**
 * Sends an organization's emails that are due and turned on. Each is remembered by what it is about
 * and by its reader, so running this again, or twice at once, sends nothing twice.
 */
export async function sendNotices(
  organizationId: string,
  channel: OpenChannel,
  { client = db, now = new Date(), requestId }: RunOptions = {},
): Promise<NoticeRun> {
  const on = await noticeSettings(organizationId, client);
  const [organization, managers] = await Promise.all([
    client.organization.findUniqueOrThrow({
      where: { id: organizationId },
      select: { name: true },
    }),
    client.user.findMany({
      where: { organizationId, role: 'MANAGER' },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: { id: true, email: true },
    }),
  ]);
  /** Whom an answer goes to: the first of these who is still a manager here, else anyone who is. */
  const answers = (...ids: (string | null | undefined)[]) =>
    (ids.map((id) => managers.find((manager) => manager.id === id)).find(Boolean) ?? managers[0])
      ?.email;

  const live = channel.mode === 'live';
  const notices: Notice[] = [];
  if (!requestId && (on.RENT_DUE || on.RENT_LATE || on.LEASE_RENEWAL))
    notices.push(...(await leaseNotices(client, organizationId, on, now, answers)));
  if (on.REPAIR_UPDATE)
    notices.push(
      ...(await repairNotices(client, organizationId, {
        since: on.REPAIR_UPDATE.since,
        now,
        // Nothing leaves a sandbox, so there is nothing to put right in time.
        until: live ? new Date(now.getTime() - UNDO_MS) : now,
        live,
        requestId,
        answers: (actorId) => answers(actorId, on.REPAIR_UPDATE!.by),
      })),
    );

  const emails = notices.flatMap((notice) =>
    noticeRecipients(notice.tenants, { rent: notice.kind.startsWith('RENT_') })
      .filter(({ email }) => !notice.except?.(email))
      .map((reader) => ({ ...notice, reader })),
  );
  if (!emails.length) return { considered: 0, sent: 0 };
  const rows = await client.emailDelivery.findMany({
    where: { organizationId, eventKey: { in: emails.map(({ eventKey }) => eventKey) } },
    select: { eventKey: true, recipient: true, status: true, errorCode: true, sentAt: true },
  });
  const earlier = new Map(rows.map((row) => [`${row.eventKey} ${row.recipient}`, row]));
  const before = ({ eventKey, reader }: (typeof emails)[number]) =>
    earlier.get(`${eventKey} ${reader.email}`);
  const fresh = emails.filter((email) => !before(email));
  const again = emails
    .flatMap((email) => {
      const row = before(email);
      return live && row && neverLeft(row) && !ADDRESS_FAULTS.includes(row.errorCode ?? '')
        ? [{ ...email, tried: row.sentAt.getTime() }]
        : [];
    })
    // Whichever has waited longest comes first, so that those which keep failing take turns.
    .sort((a, b) => a.tried - b.tried);

  const run: NoticeRun = { considered: fresh.length + again.length, sent: 0 };
  let failures = 0;
  // One that keeps failing comes last: it must not hold up the others.
  for (const { kind, eventKey, reader, content, replyTo } of [...fresh, ...again]) {
    const row = await sendMail(
      {
        organizationId,
        eventKey,
        kind,
        recipient: reader.email,
        replyTo,
        content: content({
          name: reader.name,
          origin: reader.login ? channel.origin : null,
          from: organization.name,
        }),
      },
      { client, transport: channel.transport, again: true },
    );
    const code = row.errorCode ?? '';
    if (row.status === 'ACCEPTED' || row.status === 'RECORDED') {
      run.sent++;
      failures = 0;
    }
    // "SENDING" is somebody else's, who runs this at the same moment.
    else if (row.status !== 'SENDING' && !ADDRESS_FAULTS.includes(code)) {
      failures++;
      // One that may have arrived is never sent again, so no more than one is risked at a time.
      if (row.status === 'UNCERTAIN' || SERVER_FAULTS.includes(code) || failures === GIVE_UP) {
        run.stopped = code || row.status;
        break;
      }
    }
  }
  return run;
}

type On = Awaited<ReturnType<typeof noticeSettings>>;

async function leaseNotices(
  client: PrismaClient,
  organizationId: string,
  on: On,
  now: Date,
  answers: (...ids: (string | null | undefined)[]) => string | undefined,
): Promise<Notice[]> {
  await ensureRentCharges(organizationId, now, client);
  const leases = await client.lease.findMany({
    where: {
      organizationId,
      status: 'ACTIVE',
      // Nobody is asked for rent under a lease that is still waiting for its first signatures.
      OR: [
        { agreements: { none: {} } },
        { agreements: { some: { signedAt: { not: null } } } },
        { payments: { some: { status: 'SUCCEEDED' } } },
      ],
    },
    select: {
      id: true,
      unitId: true,
      status: true,
      startDate: true,
      endDate: true,
      monthlyRent: true,
      lateFee: true,
      graceDays: true,
      rentDueDay: true,
      noticeGivenAt: true,
      moveOutDate: true,
      unit: home,
      tenants: { orderBy: [{ isPrimary: 'desc' }, { tenantId: 'asc' }], select: { tenant } },
      charges: true,
      payments: true,
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });
  const about = (lease: (typeof leases)[number]) => ({
    tenants: lease.tenants.map((entry) => entry.tenant),
    place: unitLabel(lease.unit.property, lease.unit),
  });
  const ledgers = leases.map((lease) => ({
    lease,
    ledger: {
      terms: leaseTerms(lease),
      charges: lease.charges.map((row) => ({
        ...toLedgerCharge(row),
        id: row.id,
        createdAt: row.createdAt,
      })),
      payments: lease.payments.map(toLedgerPayment),
    },
  }));
  const notices: Notice[] = [];

  if (on.RENT_DUE)
    for (const { lease, ledger } of ledgers) {
      const rent = rentDueSoon(ledger, now);
      if (!rent) continue;
      const { tenants, place } = about(lease);
      const { key, due, cents, more } = rent;
      notices.push({
        kind: 'RENT_DUE',
        eventKey: key,
        tenants,
        replyTo: answers(on.RENT_DUE.by),
        content: (reader) => rentDueMail({ ...reader, place, due, amount: formatUsd(cents), more }),
      });
    }

  if (on.RENT_LATE) {
    const late = ledgers.flatMap(({ lease, ledger }) => {
      const rent = rentTurnedLate(ledger, on.RENT_LATE!.since, now);
      return rent ? [{ lease, rent }] : [];
    });
    const reminders = late.length
      ? await client.paymentReminderAttempt.findMany({
          where: {
            organizationId,
            status: { notIn: ['FAILED', 'CANCELLED'] },
            preview: { channel: 'EMAIL', leaseId: { in: late.map(({ lease }) => lease.id) } },
          },
          select: { recipient: true, createdAt: true, preview: { select: { leaseId: true } } },
        })
      : [];
    for (const { lease, rent } of late) {
      const { tenants, place } = about(lease);
      const { key, due, cents, more, lateFrom } = rent;
      notices.push({
        kind: 'RENT_LATE',
        eventKey: key,
        tenants,
        // The manager was faster and has reminded them of it in person.
        except: (email) =>
          reminders.some(
            ({ recipient, createdAt, preview }) =>
              preview.leaseId === lease.id && recipient === email && createdAt >= lateFrom,
          ),
        replyTo: answers(on.RENT_LATE.by),
        content: (reader) =>
          rentLateMail({ ...reader, place, due, amount: formatUsd(cents), more }),
      });
    }
  }

  if (on.LEASE_RENEWAL) {
    const ending = leases.filter((lease) => endsSoon(lease, now));
    // What a lease says about its end is in its wording, which is too much to read for all of them.
    const homes = ending.length
      ? await client.lease.findMany({
          where: {
            organizationId,
            status: 'ACTIVE',
            unitId: { in: ending.map(({ unitId }) => unitId) },
          },
          select: {
            id: true,
            unitId: true,
            status: true,
            startDate: true,
            endDate: true,
            termsSnapshot: true,
            draft: { select: { data: true } },
          },
        })
      : [];
    const next = nextLeases(homes);
    for (const lease of ending) {
      const wording = homes.find(({ id }) => id === lease.id) ?? {};
      // Renewed, let to somebody else, or without an end.
      if (next.has(lease.id) || isMonthToMonth(wording)) continue;
      const { tenants, place } = about(lease);
      const { endDate: ends } = lease;
      const continues = continuesAfterEnd(wording);
      notices.push({
        kind: 'LEASE_RENEWAL',
        eventKey: `lease-renewal:${lease.id}:${ends.toISOString().slice(0, 10)}`,
        tenants,
        replyTo: answers(on.LEASE_RENEWAL.by),
        content: (reader) => leaseEndMail({ ...reader, place, ends, continues }),
      });
    }
  }
  return notices;
}

const repairKey = (changeId: string) => `repair-update:${changeId}`;

async function repairNotices(
  client: PrismaClient,
  organizationId: string,
  {
    since,
    now,
    until,
    live,
    requestId,
    answers,
  }: {
    since: Date;
    now: Date;
    until: Date;
    live: boolean;
    requestId?: string;
    answers: (actorId: string | null) => string | undefined;
  },
): Promise<Notice[]> {
  const changes = { kind: 'STATUS_CHANGED', toStatus: { not: null } };
  const recent = new Date(Math.max(since.getTime(), now.getTime() - REPAIR_NEWS_MS));
  const requests = await client.maintenanceRequest.findMany({
    where: {
      organizationId,
      ...(requestId ? { id: requestId } : {}),
      tenantId: { not: null },
      events: { some: { ...changes, createdAt: { gte: recent } } },
    },
    select: {
      id: true,
      title: true,
      vendorName: true,
      unitId: true,
      unit: home,
      tenant: {
        select: {
          ...tenant.select,
          leases: {
            where: { lease: { status: 'ACTIVE' } },
            select: { lease: { select: { unitId: true } } },
          },
        },
      },
      events: {
        where: { ...changes, createdAt: { gte: since } },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        select: { id: true, fromStatus: true, toStatus: true, createdAt: true, actorId: true },
      },
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });
  const told = new Set(
    (
      await client.emailDelivery.findMany({
        where: {
          organizationId,
          status: { notIn: live ? ['FAILED', 'RECORDED'] : ['FAILED'] },
          eventKey: { in: requests.flatMap(({ events }) => events.map(({ id }) => repairKey(id))) },
        },
        select: { eventKey: true },
      })
    ).map(({ eventKey }) => eventKey),
  );
  return requests.flatMap((request) => {
    const news = repairNews(request.events, ({ id }) => told.has(repairKey(id)));
    if (!news?.toStatus || !request.tenant || news.createdAt < recent || news.createdAt > until)
      return [];
    const { id, title, vendorName: vendor, unit, unitId } = request;
    // Whoever has moved out has nothing to do with the home any more.
    if (!request.tenant.leases.some(({ lease }) => lease.unitId === unitId)) return [];
    const { toStatus: status } = news;
    const place = unitLabel(unit.property, unit);
    return {
      kind: 'REPAIR_UPDATE' as const,
      eventKey: repairKey(news.id),
      tenants: [request.tenant],
      replyTo: answers(news.actorId),
      content: (reader) => repairMail({ ...reader, requestId: id, title, status, vendor, place }),
    } satisfies Notice;
  });
}
