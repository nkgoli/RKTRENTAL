import type { OfferAnswer, Prisma, PrismaClient } from '@prisma/client';
import { may } from '@/lib/auth/areas';
import type { AuthSession } from '@/lib/auth/session';
import { db } from '@/lib/db/client';
import type { Offer } from '@/lib/homes/types';
import { formatUsd, toCents } from '@/lib/ledger/core';
import { homeLeases } from '@/lib/ledger/store';
import { listText } from '@/lib/lease-create/format';
import { parseLeaseDate, parseMoney } from '@/lib/leases/core';
import { nextStart } from '@/lib/leases/current';
import { recordLeaseEvents } from '@/lib/leases/events';
import { startAfter } from '@/lib/leases/next';
import type { MailChannel, Sender } from '@/lib/mail/channel';
import { offerMail } from '@/lib/mail/messages';
import { MailPaceError, nextKey } from '@/lib/mail/pace';
import { sendMail } from '@/lib/mail/send';
import { mailProblem, mailStatus } from '@/lib/mail/status';
import { validEmail } from '@/lib/notifications/reminder-content';
import { formatDate, unitLabel } from '@/lib/properties/format';

/** A new lease offered to the tenants of one that ends, and what they say to it. */

export class OfferError extends Error {
  constructor(
    message: string,
    public readonly field?: 'rent' | 'until',
  ) {
    super(message);
  }
}

type Options = { client?: PrismaClient; now?: Date };
type Tx = Prisma.TransactionClient;

const day = (date: Date) => date.toISOString().slice(0, 10);
const shown = {
  id: true,
  leaseId: true,
  monthlyRent: true,
  endDate: true,
  sentAt: true,
  remindedAt: true,
  answer: true,
  answeredAt: true,
} satisfies Prisma.RenewalOfferSelect;
type OfferRow = Prisma.RenewalOfferGetPayload<{ select: typeof shown }>;

const viewOf = (row: OfferRow): Offer => ({
  id: row.id,
  rentCents: toCents(row.monthlyRent),
  until: day(row.endDate),
  sent: day(row.sentAt),
  reminded: row.remindedAt && day(row.remindedAt),
  answer: row.answer && (row.answer === 'AGREED' ? 'agreed' : 'declined'),
  answered: row.answeredAt && day(row.answeredAt),
});

const lastSentFirst = [
  { sentAt: 'desc' },
  { id: 'desc' },
] satisfies Prisma.RenewalOfferOrderByWithRelationInput[];

/** The offer that counts on each of these leases: the last one sent. */
export async function offersOn(
  organizationId: string,
  leaseIds: string[],
  client: PrismaClient | Tx = db,
): Promise<Map<string, Offer>> {
  if (!leaseIds.length) return new Map();
  const rows = await client.renewalOffer.findMany({
    where: { organizationId, leaseId: { in: leaseIds } },
    orderBy: lastSentFirst,
    distinct: ['leaseId'],
    select: shown,
  });
  return new Map(rows.map((row) => [row.leaseId, viewOf(row)]));
}

const about = {
  id: true,
  endDate: true,
  term: true,
  rentDueDay: true,
  rentSteps: true,
  moveOutDate: true,
  unit: {
    select: {
      number: true,
      isImplicit: true,
      property: { select: { name: true } },
      leases: homeLeases,
    },
  },
  tenants: {
    orderBy: [{ isPrimary: 'desc' }, { tenantId: 'asc' }],
    select: {
      tenant: {
        select: {
          id: true,
          name: true,
          email: true,
          user: { select: { email: true, passwordHash: true } },
        },
      },
    },
  },
} satisfies Prisma.LeaseSelect;
type OfferedLease = Prisma.LeaseGetPayload<{ select: typeof about }>;

/** A lease that can still be renewed, or why it can't. */
async function openLease(client: PrismaClient | Tx, organizationId: string, leaseId: string) {
  const lease = await client.lease.findFirst({
    where: { id: leaseId, organizationId, status: 'ACTIVE' },
    select: about,
  });
  if (!lease) throw new OfferError('This lease is over.');
  if (lease.moveOutDate) throw new OfferError('These tenants are moving out.');
  if (nextStart(lease)) throw new OfferError('The next lease is set up already.');
  return lease;
}

/** The last offer sent on a lease, locked until the transaction is over. */
async function lastOffer(tx: Tx, organizationId: string, offerId: string) {
  await tx.$queryRaw`
    SELECT l."id" FROM "Lease" l JOIN "RenewalOffer" o ON o."leaseId" = l."id"
    WHERE o."id" = ${offerId} AND o."organizationId" = ${organizationId} FOR UPDATE OF l`;
  const offer = await tx.renewalOffer.findFirst({
    where: { id: offerId, organizationId },
    select: shown,
  });
  if (!offer) throw new OfferError('Offer not found.');
  const last = await tx.renewalOffer.findFirst({
    where: { organizationId, leaseId: offer.leaseId },
    orderBy: lastSentFirst,
    select: { id: true },
  });
  if (last?.id !== offerId) throw new OfferError('There is a newer offer.');
  return offer;
}

export type OfferMails = {
  /** Names of those an email went to. */
  sent: string[];
  /** The sandbox keeps emails instead of sending them. */
  test: boolean;
  /** What went wrong, or why somebody got none. */
  problems: string[];
};

/** Emails an offer to everybody on the lease. It stands either way, so a failure is no error. */
async function emailOffer(
  sender: Sender,
  offer: OfferRow,
  lease: OfferedLease,
  channel: MailChannel,
  { client, now, again }: Required<Options> & { again: boolean },
): Promise<OfferMails> {
  const { organizationId } = sender;
  const mails: OfferMails = { sent: [], test: channel.mode === 'sandbox', problems: [] };
  if (channel.mode === 'off') return { ...mails, problems: [channel.reason] };
  const { name: from } = await client.organization.findUniqueOrThrow({
    where: { id: organizationId },
    select: { name: true },
  });
  for (const { tenant } of lease.tenants) {
    const { name, user } = tenant;
    const recipient = (user?.email || tenant.email || '').trim().toLowerCase();
    if (!validEmail(recipient)) {
      mails.problems.push(`${name} has no email address.`);
      continue;
    }
    try {
      const key = `renewal-offer:${offer.id}`;
      const row = await sendMail(
        {
          organizationId,
          eventKey: again
            ? await nextKey(client, organizationId, `${key}:again`, recipient, now.getTime())
            : key,
          kind: 'RENEWAL_OFFER',
          recipient,
          replyTo: sender.email,
          content: offerMail({
            name,
            place: unitLabel(lease.unit.property, lease.unit),
            // Somebody without a login answers by email.
            origin: user?.passwordHash ? channel.origin : null,
            from,
            manager: sender.name,
            rent: formatUsd(toCents(offer.monthlyRent)),
            starts: startAfter(lease, offer.sentAt),
            ends: offer.endDate,
            again,
          }),
        },
        { client, transport: channel.transport },
      );
      const problem = mailProblem(mailStatus(row), name);
      if (problem) mails.problems.push(problem);
      else mails.sent.push(name);
    } catch (error) {
      if (!(error instanceof MailPaceError)) console.warn('Offer email could not be sent');
      mails.problems.push(
        error instanceof MailPaceError ? error.message : `The email to ${name} could not be sent.`,
      );
    }
  }
  return mails;
}

const termsText = (rent: Prisma.Decimal | string, until: Date) =>
  `${formatUsd(toCents(rent))} a month until ${formatDate(until)}`;

/** Offers a new lease from the day after this one. It takes the place of an earlier offer. */
export async function sendOffer(
  sender: Sender,
  leaseId: string,
  input: { rent: string; until: string },
  channel: MailChannel,
  { client = db, now = new Date() }: Options = {},
): Promise<OfferMails> {
  const { organizationId } = sender;
  const lease = await openLease(client, organizationId, leaseId);
  const rent = parseMoney(input.rent);
  if (!rent || Number(rent) <= 0) throw new OfferError('Enter the new rent.', 'rent');
  const until = parseLeaseDate(input.until);
  const starts = startAfter(lease, now);
  if (!until || until <= starts)
    throw new OfferError(`Choose a day after ${formatDate(starts)}.`, 'until');
  const offer = await client.$transaction(async (tx) => {
    const created = await tx.renewalOffer.create({
      data: {
        organizationId,
        leaseId,
        monthlyRent: rent,
        endDate: until,
        sentAt: now,
        sentById: sender.subjectId,
      },
      select: shown,
    });
    await recordLeaseEvents(tx, organizationId, leaseId, [
      {
        kind: 'NOTE',
        actorName: sender.name,
        message: `New lease offered: ${termsText(rent, until)}`,
      },
    ]);
    return created;
  });
  return emailOffer(sender, offer, lease, channel, { client, now, again: false });
}

/** Sends an offer that nobody has answered once more. */
export async function remindOffer(
  sender: Sender,
  offerId: string,
  channel: MailChannel,
  { client = db, now = new Date() }: Options = {},
): Promise<OfferMails> {
  const { organizationId } = sender;
  const { offer, lease } = await client.$transaction(async (tx) => {
    const offer = await lastOffer(tx, organizationId, offerId);
    if (offer.answer) throw new OfferError('They have answered already.');
    return { offer, lease: await openLease(tx, organizationId, offer.leaseId) };
  });
  const mails = await emailOffer(sender, offer, lease, channel, { client, now, again: true });
  if (mails.sent.length)
    await client.renewalOffer.updateMany({
      where: { id: offerId, organizationId },
      data: { remindedAt: now },
    });
  return mails;
}

type Answering = Pick<AuthSession, 'role' | 'areas' | 'organizationId' | 'subjectId' | 'name'> & {
  tenantId?: string | null;
};

/**
 * What the tenants say to an offer: one of them, or a manager they told. A manager can put it right
 * later on; a tenant who changes their mind has to talk to the manager.
 */
export async function answerOffer(
  who: Answering,
  offerId: string,
  answer: OfferAnswer,
  { client = db, now = new Date() }: Options = {},
): Promise<void> {
  const { organizationId, subjectId } = who;
  const manager = may(who, 'LEASING');
  await client.$transaction(async (tx) => {
    const offer = await lastOffer(tx, organizationId, offerId);
    const lease = await openLease(tx, organizationId, offer.leaseId);
    const people = lease.tenants.map(({ tenant }) => tenant);
    const tenant = people.find(({ id }) => id === who.tenantId);
    if (!manager && (who.role !== 'TENANT' || !tenant)) throw new OfferError('Offer not found.');
    if (offer.answer === answer) return;
    if (offer.answer && !manager)
      throw new OfferError('This offer has been answered. Ask your manager to change it.');
    await tx.renewalOffer.updateMany({
      where: { id: offerId, organizationId },
      data: { answer, answeredAt: now, answeredById: subjectId },
    });
    const name = manager ? listText(people.map((one) => one.name)) : tenant!.name;
    await recordLeaseEvents(tx, organizationId, offer.leaseId, [
      {
        kind: 'NOTE',
        tenantId: manager ? null : tenant!.id,
        actorName: who.name,
        message:
          answer === 'AGREED'
            ? `${name} agreed to a new lease: ${termsText(offer.monthlyRent, offer.endDate)}`
            : `${name} turned down the new lease`,
      },
    ]);
  });
}
