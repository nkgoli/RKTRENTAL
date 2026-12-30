import type { PrismaClient } from '@prisma/client';
import { db } from '@/lib/db/client';
import { rented, rents } from '@/lib/leases/current';
import { formatUsd, rentOn, toCents } from '@/lib/ledger/core';
import { sendDueMails, type DueMail, type MailRun } from '@/lib/mail/batch';
import type { OpenChannel } from '@/lib/mail/channel';
import {
  autopayFailedMail,
  autopayMoreMail,
  autopayOffMail,
  autopayOnMail,
  autopayPaidMail,
} from '@/lib/mail/messages';
import { validEmail } from '@/lib/notifications/reminder-content';
import { cardFeeCents } from '@/lib/payments/card-fee';
import { failureText } from '@/lib/payments/failures';
import { cardFees } from '@/lib/payments/settings';
import { unitLabel } from '@/lib/properties/format';
import { methodLabel } from '@/lib/tenant-pay/core';
import { daysAfter, nextTurn, takenOn } from './plan';
import { leaseAutopays, methodOf, openRent } from './store';
import { agreement, dollars, settingsPath } from './words';

/**
 * What a tenant is told about their own autopay: what they agreed to, what it paid, and what it
 * couldn't. These go out whatever else is turned off, except for the news that all went well.
 */

/** Later than this, it is no longer news. */
const NEWS_DAYS = 3;
/** Rent it couldn't get is worth an email for as long as it is open, up to so many days. */
const FAILED_DAYS = 30;
/** How far ahead the next payment, or a higher rent, is looked for. */
const AHEAD_DAYS = 62;

export async function sendAutopayMails(
  organizationId: string,
  channel: OpenChannel,
  {
    client = db,
    now = new Date(),
    autopayId,
  }: {
    client?: PrismaClient;
    now?: Date;
    /** Only about this one. */
    autopayId?: string;
  } = {},
): Promise<MailRun> {
  const since = (days: number) => ({ gte: daysAfter(now, -days) });
  const autopays = await client.autopay.findMany({
    where: {
      organizationId,
      ...(autopayId && { id: autopayId }),
      OR: [{ stoppedAt: null }, { stoppedAt: since(FAILED_DAYS) }],
    },
    include: {
      tenant: {
        select: {
          name: true,
          email: true,
          user: { select: { email: true, emailNotificationsEnabled: true } },
          leases: rented,
        },
      },
      unit: {
        select: {
          number: true,
          isImplicit: true,
          property: { select: { name: true, state: true } },
        },
      },
      paymentMethod: { select: { id: true, type: true, last4: true, funding: true } },
      runs: {
        where: { createdAt: since(FAILED_DAYS) },
        include: {
          payment: {
            select: { status: true, providerReference: true, cardFee: true, failure: true },
          },
          paymentMethod: { select: { type: true, last4: true, problem: true } },
        },
        orderBy: [{ dueDate: 'asc' }, { id: 'asc' }],
      },
    },
    orderBy: { id: 'asc' },
  });
  if (!autopays.length) return { considered: 0, sent: 0 };
  const leases = autopays.flatMap(({ unitId, tenant }) =>
    tenant.leases.flatMap(({ lease }) => (lease.unitId === unitId ? [lease] : [])),
  );
  const starts = leases.map(({ startDate }) => startDate.getTime());
  const [organization, manager, rateIn, ledgers] = await Promise.all([
    client.organization.findUniqueOrThrow({
      where: { id: organizationId },
      select: { name: true, email: true },
    }),
    client.user.findFirst({
      where: { organizationId, role: 'MANAGER' },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: { email: true },
    }),
    cardFees(organizationId, client),
    leaseAutopays(client, organizationId, {
      now,
      until: daysAfter(new Date(Math.max(now.getTime(), ...starts)), AHEAD_DAYS),
      leaseIds: [
        ...new Set([
          ...leases.map(({ id }) => id),
          ...autopays.flatMap(({ runs }) => runs.map(({ leaseId }) => leaseId)),
        ]),
      ],
    }),
  ]);
  const turns = ledgers.flatMap((ledger) => ledger.turns);

  const mails = autopays.flatMap((autopay): DueMail[] => {
    const { id, unitId, unit, tenant, runs, agreedAt, stoppedAt } = autopay;
    const recipient = (tenant.email || tenant.user?.email || '').trim().toLowerCase();
    if (!validEmail(recipient)) return [];
    const reader = {
      name: tenant.name,
      place: unitLabel(unit.property, unit),
      origin: channel.origin,
      from: organization.name,
    };
    const settings = settingsPath(unitId);
    const mail = (eventKey: string, content: DueMail['content']): DueMail => ({
      kind: 'AUTOPAY',
      eventKey,
      recipient,
      replyTo: organization.email ?? manager?.email,
      content,
    });
    const news = (date: Date) => date >= daysAfter(now, -NEWS_DAYS);
    const own = turns.filter((turn) => turn.autopayId === id);
    const due: DueMail[] = [];

    if (!stoppedAt && news(agreedAt))
      due.push(
        mail(`autopay-on:${id}:${agreedAt.getTime()}`, () => {
          const method = methodOf(autopay.paymentMethod);
          const next = nextTurn(own);
          const feeRate = rateIn(unit.property.state);
          return autopayOnMail({
            ...reader,
            settings,
            changed: agreedAt > autopay.since,
            agreement: agreement(organization.name, {
              daysBefore: autopay.daysBefore,
              shareCents: autopay.share && toCents(autopay.share),
              upToCents: toCents(autopay.upTo),
              method,
              feeRate,
            }),
            next: next && {
              on: takenOn(next, now),
              amount: formatUsd(next.cents),
              cardFee: dollars(cardFeeCents(method, next.cents, feeRate)),
            },
          });
        }),
      );

    if (stoppedAt && news(stoppedAt))
      due.push(
        mail(`autopay-off:${id}:${stoppedAt.getTime()}`, () =>
          autopayOffMail({
            ...reader,
            // It can have ended together with their login.
            origin: tenant.user && channel.origin,
            ended: !rents(tenant, unitId, now),
            byLandlord: autopay.stoppedByOffice,
            sent: dollars(
              runs.reduce(
                (sum, { payment, amount }) =>
                  payment?.status === 'PENDING' ? sum + toCents(amount) : sum,
                0,
              ),
            ),
          }),
        ),
      );

    for (const run of runs) {
      const { payment, dueDate } = run;
      const ledger = ledgers.find(({ leaseId }) => leaseId === run.leaseId);
      const left = ledger ? openRent(ledger, dueDate) : 0;
      const amount = toCents(run.amount);
      const method = methodLabel(run.paymentMethod.type, run.paymentMethod.last4);
      const arrived = payment?.status === 'SUCCEEDED';
      // Without the provider's answer, nobody knows yet whether it is on its way.
      const sent = payment?.status === 'PENDING' && payment.providerReference;
      if ((arrived || sent) && news(run.createdAt)) {
        if (tenant.user?.emailNotificationsEnabled === false) continue;
        due.push(
          mail(`autopay-paid:${run.id}`, () =>
            autopayPaidMail({
              ...reader,
              due: dueDate,
              amount: formatUsd(amount),
              cardFee: dollars(toCents(payment.cardFee)),
              method,
              arrived,
              left: dollars(left),
            }),
          ),
        );
      }
      if ((run.status === 'MISSED' || payment?.status === 'FAILED') && left > 0)
        due.push(
          mail(`autopay-failed:${run.id}`, () =>
            autopayFailedMail({
              ...reader,
              due: dueDate,
              left: formatUsd(Math.min(amount, left)),
              method,
              reason:
                !payment && ledger!.onlineOff
                  ? 'Online payments are off'
                  : failureText(payment ? payment.failure : run.paymentMethod.problem),
            }),
          ),
        );
    }

    const more = own
      .filter((turn) => turn.wantedCents > turn.cents && turn.dueDate <= daysAfter(now, AHEAD_DAYS))
      .sort((a, b) => a.dueDate.getTime() - b.dueDate.getTime())[0];
    if (more) {
      const { terms } = ledgers.find(({ leaseId }) => leaseId === more.leaseId)!;
      const rentCents = rentOn(terms, more.dueDate);
      due.push(
        mail(`autopay-more:${id}:${agreedAt.getTime()}:${rentCents}`, () =>
          autopayMoreMail({
            ...reader,
            settings,
            due: more.dueDate,
            rent: formatUsd(rentCents),
            upTo: formatUsd(toCents(autopay.upTo)),
          }),
        ),
      );
    }
    return due;
  });
  return sendDueMails(organizationId, channel, mails, client);
}
