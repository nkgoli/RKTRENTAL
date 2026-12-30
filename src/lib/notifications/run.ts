import type { Prisma, PrismaClient } from '@prisma/client';
import { may, type Area } from '@/lib/auth/areas';
import { daysAfter, takenOn } from '@/lib/autopay/plan';
import { leaseAutopays, workingTurns, type LeaseAutopay } from '@/lib/autopay/store';
import { dollars, settingsPath } from '@/lib/autopay/words';
import { db } from '@/lib/db/client';
import { goesOn, nextStart } from '@/lib/leases/current';
import { lateFeesFrom } from '@/lib/ledger/automatic-fees';
import { formatUsd } from '@/lib/ledger/core';
import {
  homeLeases,
  inForce,
  ensureRentCharges,
  feeTerms,
  rentSchedule,
  toLedgerCharge,
  toLedgerPayment,
} from '@/lib/ledger/store';
import { sendDueMails, type MailRun } from '@/lib/mail/batch';
import type { OpenChannel } from '@/lib/mail/channel';
import type { MailContent } from '@/lib/mail/layout';
import { concerns, residences } from '@/lib/maintenance/concerns';
import {
  autopayDueMail,
  leaseEndMail,
  rentDueMail,
  rentLateMail,
  repairMail,
} from '@/lib/mail/messages';
import { cardFeeCents } from '@/lib/payments/card-fee';
import { providerOf } from '@/lib/payments/provider';
import { cardFees } from '@/lib/payments/settings';
import { unitLabel } from '@/lib/properties/format';
import type { PaymentsProvider } from '@/lib/providers/types';
import { methodLabel } from '@/lib/tenant-pay/core';
import { RENT_DUE_DAYS, type NoticeKind } from './kinds';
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

type Notice = {
  kind: NoticeKind;
  eventKey: string;
  tenants: NoticeTenant[];
  /** Addresses that were told in another way. */
  except?: (email: string) => boolean;
  replyTo?: string;
  content: (reader: { name: string; origin: string | null; from: string }) => MailContent;
};
type RunOptions = {
  client?: PrismaClient;
  now?: Date;
  /** Only the news of one repair. */
  requestId?: string;
  provider?: PaymentsProvider;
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
  { client = db, now = new Date(), requestId, provider }: RunOptions = {},
): Promise<MailRun> {
  const on = await noticeSettings(organizationId, client);
  const [organization, team] = await Promise.all([
    client.organization.findUniqueOrThrow({
      where: { id: organizationId },
      select: { name: true, email: true },
    }),
    client.user.findMany({
      where: { organizationId, role: { in: ['MANAGER', 'HELPER'] } },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: { id: true, email: true, role: true, areas: true },
    }),
  ]);
  /**
   * Where an answer goes: to the company's own address, else to the first of these whose work this still
   * is, else to whoever runs it all.
   */
  const answers: Answers = (area, ...ids) =>
    organization.email ??
    (
      ids.map((id) => team.find((one) => one.id === id && may(one, area))).find(Boolean) ??
      team.find(({ role }) => role === 'MANAGER')
    )?.email;

  const live = channel.mode === 'live';
  const notices: Notice[] = [];
  if (!requestId && (on.RENT_DUE || on.RENT_LATE || on.LEASE_RENEWAL))
    notices.push(...(await leaseNotices(client, organizationId, on, now, answers, provider)));
  if (on.REPAIR_UPDATE)
    notices.push(
      ...(await repairNotices(client, organizationId, {
        since: on.REPAIR_UPDATE.since,
        now,
        // Nothing leaves a sandbox, so there is nothing to put right in time.
        until: live ? new Date(now.getTime() - UNDO_MS) : now,
        live,
        requestId,
        answers: (actorId) => answers('REPAIRS', actorId, on.REPAIR_UPDATE!.by),
      })),
    );

  const emails = notices.flatMap((notice) =>
    noticeRecipients(notice.tenants, { rent: notice.kind.startsWith('RENT_') })
      .filter(({ email }) => !notice.except?.(email))
      .map((reader) => ({ ...notice, reader })),
  );
  return sendDueMails(
    organizationId,
    channel,
    emails.map(({ kind, eventKey, replyTo, content, reader }) => ({
      kind,
      eventKey,
      replyTo,
      recipient: reader.email,
      content: () =>
        content({
          name: reader.name,
          origin: reader.login ? channel.origin : null,
          from: organization.name,
        }),
    })),
    client,
  );
}

type On = Awaited<ReturnType<typeof noticeSettings>>;
type Answers = (area: Area, ...ids: (string | null | undefined)[]) => string | undefined;

async function leaseNotices(
  client: PrismaClient,
  organizationId: string,
  on: On,
  now: Date,
  answers: Answers,
  provider?: PaymentsProvider,
): Promise<Notice[]> {
  await ensureRentCharges(organizationId, now, client);
  const addsFees = Boolean(await lateFeesFrom(organizationId, client));
  const leases = await client.lease.findMany({
    where: { organizationId, status: 'ACTIVE', ...inForce },
    select: {
      id: true,
      unitId: true,
      status: true,
      startDate: true,
      endDate: true,
      term: true,
      monthlyFrom: true,
      chargedFrom: true,
      monthlyRent: true,
      lateFee: true,
      lateFeesOff: true,
      graceDays: true,
      rentDueDay: true,
      rentSteps: true,
      rentExtras: true,
      comingRent: true,
      prorateFirstMonth: true,
      prorateLastMonth: true,
      noticeGivenAt: true,
      moveOutDate: true,
      unit: {
        select: {
          ...home.select,
          property: { select: { name: true, state: true } },
          leases: homeLeases,
        },
      },
      offers: { select: { id: true }, take: 1 },
      tenants: {
        orderBy: [{ isPrimary: 'desc' }, { tenantId: 'asc' }],
        select: { tenantId: true, tenant },
      },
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
      terms: rentSchedule(lease),
      charges: lease.charges.map((row) => ({
        ...toLedgerCharge(row),
        id: row.id,
        createdAt: row.createdAt,
      })),
      payments: lease.payments.map(toLedgerPayment),
      fees: addsFees && !lease.lateFeesOff ? feeTerms(lease) : null,
    },
  }));
  const notices: Notice[] = [];

  if (on.RENT_DUE) {
    const { autopays, rateIn } = await autopayAhead(client, organizationId, now, provider);
    for (const { lease, ledger } of ledgers) {
      const { turns = [], rules = [] } = autopays.get(lease.id) ?? {};
      const rent = rentDueSoon(ledger, now, turns);
      if (!rent) continue;
      const { place } = about(lease);
      const feeRate = rateIn(lease.unit.property.state);
      const { key: eventKey, due, by, cents, more, autopayCents } = rent;
      const replyTo = answers('MONEY', on.RENT_DUE.by);
      const paying = turns.filter(
        (turn) => turn.cents > 0 && turn.dueDate.getTime() === due.getTime(),
      );
      for (const turn of paying) {
        const { method } = rules.find(({ id }) => id === turn.autopayId)!;
        notices.push({
          kind: 'RENT_DUE',
          eventKey,
          tenants: lease.tenants.flatMap((one) =>
            one.tenantId === turn.tenantId ? [one.tenant] : [],
          ),
          replyTo,
          content: (reader) =>
            autopayDueMail({
              ...reader,
              place,
              due,
              by,
              on: takenOn(turn, now),
              amount: formatUsd(turn.cents),
              cardFee: dollars(cardFeeCents(method, turn.cents, feeRate)),
              method: methodLabel(method.type, method.last4),
              left: dollars(cents),
              settings: settingsPath(lease.unitId),
            }),
        });
      }
      // The others are only asked for what is left.
      if (!cents) continue;
      const fee = rent.fee && { amount: formatUsd(rent.fee.cents), after: rent.fee.after };
      notices.push({
        kind: 'RENT_DUE',
        eventKey,
        tenants: lease.tenants
          .filter(({ tenantId }) => !paying.some((turn) => turn.tenantId === tenantId))
          .map((one) => one.tenant),
        replyTo,
        content: (reader) =>
          rentDueMail({
            ...reader,
            place,
            due,
            by,
            amount: formatUsd(cents),
            more,
            autopay: dollars(autopayCents ?? 0),
            fee,
          }),
      });
    }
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
            status: { notIn: ['FAILED', 'CANCELLED', 'UNCERTAIN'] },
            preview: { channel: 'EMAIL', leaseId: { in: late.map(({ lease }) => lease.id) } },
          },
          select: { recipient: true, createdAt: true, preview: { select: { leaseId: true } } },
        })
      : [];
    for (const { lease, rent } of late) {
      const { tenants, place } = about(lease);
      const { key, by, cents, more, lateFrom, feeCents } = rent;
      const fee = feeCents ? formatUsd(feeCents) : undefined;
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
        replyTo: answers('MONEY', on.RENT_LATE.by),
        content: (reader) =>
          rentLateMail({ ...reader, place, due: by, amount: formatUsd(cents), more, fee }),
      });
    }
  }

  if (on.LEASE_RENEWAL)
    for (const lease of leases) {
      // Renewed, let to somebody else, or a new lease has been offered to them.
      if (!endsSoon(lease, now) || nextStart(lease) || lease.offers.length) continue;
      const { tenants, place } = about(lease);
      const { endDate: ends } = lease;
      const continues = goesOn(lease);
      notices.push({
        kind: 'LEASE_RENEWAL',
        eventKey: `lease-renewal:${lease.id}:${ends.toISOString().slice(0, 10)}`,
        tenants,
        replyTo: answers('LEASING', on.LEASE_RENEWAL.by),
        content: (reader) => leaseEndMail({ ...reader, place, ends, continues }),
      });
    }
  return notices;
}

/** What autopay is going to pay of the rent that is announced. */
async function autopayAhead(
  client: PrismaClient,
  organizationId: string,
  now: Date,
  given?: PaymentsProvider,
): Promise<{ autopays: Map<string, LeaseAutopay>; rateIn: (state: string) => number }> {
  const autopays = await leaseAutopays(client, organizationId, {
    now,
    until: daysAfter(now, RENT_DUE_DAYS),
  });
  if (!autopays.length) return { autopays: new Map(), rateIn: () => 0 };
  const provider = await providerOf(organizationId, { client, provider: given });
  return {
    autopays: new Map(
      autopays.map((lease) => [lease.leaseId, { ...lease, turns: workingTurns(lease, provider) }]),
    ),
    rateIn: await cardFees(organizationId, client),
  };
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
      ...{ unitId: true, propertyId: true },
      property: { select: { name: true } },
      unit: { select: { number: true, isImplicit: true } },
      tenant: { select: { ...tenant.select, ...residences } },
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
    const { id, title, vendorName: vendor, unit, property } = request;
    // Whoever has moved out has nothing to do with it any more.
    if (!concerns(request.tenant, request, now)) return [];
    const { toStatus: status } = news;
    const place = unit ? unitLabel(property, unit) : property.name;
    return {
      kind: 'REPAIR_UPDATE' as const,
      eventKey: repairKey(news.id),
      tenants: [request.tenant],
      replyTo: answers(news.actorId),
      content: (reader) => repairMail({ ...reader, requestId: id, title, status, vendor, place }),
    } satisfies Notice;
  });
}
