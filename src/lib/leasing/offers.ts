import type { OfferAnswer, Prisma, PrismaClient } from '@prisma/client';
import { may } from '@/lib/auth/areas';
import type { AuthSession } from '@/lib/auth/session';
import { db } from '@/lib/db/client';
import type { Offer } from '@/lib/homes/types';
import { extrasOn, formatUsd, rentTerms, toCents } from '@/lib/ledger/core';
import { partText } from '@/lib/ledger/extras';
import { homeLeases } from '@/lib/ledger/store';
import { listText } from '@/lib/lease-create/format';
import { parseLeaseDate, parseMoney } from '@/lib/leases/core';
import { nextStart } from '@/lib/leases/current';
import { recordLeaseEvents } from '@/lib/leases/events';
import { startAfter } from '@/lib/leases/next';
import type { MailChannel, Sender } from '@/lib/mail/channel';
import { offerMail, offerWithdrawnMail } from '@/lib/mail/messages';
import { MailPaceError, nextKey } from '@/lib/mail/pace';
import { sendMail } from '@/lib/mail/send';
import { mailProblem, mailStatus } from '@/lib/mail/status';
import { validEmail } from '@/lib/notifications/reminder-content';
import { formatDate, unitLabel } from '@/lib/properties/format';
import { dayIn } from '@/lib/reader-day';
import { withoutRenewal } from '@/lib/tenant-portal/core';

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
  withdrawnAt: true,
} satisfies Prisma.RenewalOfferSelect;
type OfferRow = Prisma.RenewalOfferGetPayload<{ select: typeof shown }>;

const viewOf = (row: OfferRow, zone?: string): Offer => ({
  id: row.id,
  rentCents: toCents(row.monthlyRent),
  until: day(row.endDate),
  sent: dayIn(zone, row.sentAt),
  reminded: row.remindedAt && dayIn(zone, row.remindedAt),
  answer: row.answer && (row.answer === 'AGREED' ? 'agreed' : 'declined'),
  answered: row.answeredAt && dayIn(zone, row.answeredAt),
});

const lastSentFirst = [
  { sentAt: 'desc' },
  { id: 'desc' },
] satisfies Prisma.RenewalOfferOrderByWithRelationInput[];

async function rowsOn(client: PrismaClient | Tx, organizationId: string, leaseIds: string[]) {
  if (!leaseIds.length) return [];
  const rows = await client.renewalOffer.findMany({
    where: { organizationId, leaseId: { in: leaseIds } },
    orderBy: lastSentFirst,
    distinct: ['leaseId'],
    select: shown,
  });
  return rows.filter(({ withdrawnAt }) => !withdrawnAt);
}

/** The offer that counts on each of these leases: the last one sent, unless it was withdrawn. */
export async function offersOn(
  organizationId: string,
  leaseIds: string[],
  client: PrismaClient | Tx = db,
  /** Of whoever reads when it was sent and answered. */
  zone?: string,
): Promise<Map<string, Offer>> {
  const rows = await rowsOn(client, organizationId, leaseIds);
  return new Map(rows.map((row) => [row.leaseId, viewOf(row, zone)]));
}

/** The one on a lease for its tenants, and when what they are offered would start. */
export async function offerTo(
  organizationId: string,
  lease: Parameters<typeof startAfter>[0] & { id: string },
  { client = db, zone }: Pick<Options, 'client'> & { zone?: string } = {},
): Promise<(Offer & { starts: Date }) | null> {
  const [row] = await rowsOn(client, organizationId, [lease.id]);
  return row ? { ...viewOf(row, zone), starts: startAfter(lease, row.sentAt) } : null;
}

const about = {
  id: true,
  endDate: true,
  term: true,
  monthlyRent: true,
  rentDueDay: true,
  rentSteps: true,
  rentExtras: true,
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
  if (offer.withdrawnAt) throw new OfferError('This offer was withdrawn.');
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

/**
 * Emails everybody on the lease about their offer. What was done stands either way, so a failure is
 * no error.
 */
async function emailOffer(
  sender: Sender,
  offer: OfferRow,
  lease: OfferedLease,
  channel: MailChannel,
  { client, now, what }: Required<Options> & { what: 'new' | 'again' | 'withdrawn' },
): Promise<OfferMails> {
  const { organizationId } = sender;
  const mails: OfferMails = { sent: [], test: channel.mode === 'sandbox', problems: [] };
  if (channel.mode === 'off') return { ...mails, problems: [channel.reason] };
  const starts = startAfter(lease, offer.sentAt);
  // What is charged with the rent goes on with the new lease.
  const extras = extrasOn(rentTerms(lease), starts).map((extra) => partText(extra, formatUsd));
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
      const about = {
        name,
        place: unitLabel(lease.unit.property, lease.unit),
        from,
        manager: sender.name,
        rent: formatUsd(toCents(offer.monthlyRent)),
        starts,
        ends: offer.endDate,
      };
      const row = await sendMail(
        {
          organizationId,
          eventKey:
            what === 'again'
              ? await nextKey(client, organizationId, `${key}:again`, recipient, now.getTime())
              : what === 'withdrawn'
                ? `${key}:withdrawn`
                : key,
          kind: 'RENEWAL_OFFER',
          recipient,
          replyTo: sender.email,
          content:
            what === 'withdrawn'
              ? offerWithdrawnMail({ ...about, otherwise: withoutRenewal(lease) })
              : offerMail({
                  ...about,
                  extras: extras.join(', '),
                  // Somebody without a login answers by email.
                  origin: user?.passwordHash ? channel.origin : null,
                  again: what === 'again',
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

/** Nobody was to get an email. */
const NO_MAILS: OfferMails = { sent: [], test: false, problems: [] };

/**
 * Offers a new lease from the day after this one. It takes the place of an earlier offer. One that was
 * made in person is only written down.
 */
export async function sendOffer(
  sender: Sender,
  leaseId: string,
  input: { rent: string; until: string; email: boolean },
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
  if (!input.email) return NO_MAILS;
  return emailOffer(sender, offer, lease, channel, { client, now, what: 'new' });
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
  const mails = await emailOffer(sender, offer, lease, channel, { client, now, what: 'again' });
  if (mails.sent.length)
    await client.renewalOffer.updateMany({
      where: { id: offerId, organizationId },
      data: { remindedAt: now },
    });
  return mails;
}

/** What the manager saw is out of date: nothing is done over the tenants' heads. */
function assertSeen(offer: Pick<OfferRow, 'answer'>, seen: OfferAnswer | null | undefined) {
  if (seen !== undefined && offer.answer !== seen)
    throw new OfferError('Their answer has changed in the meantime.');
}

/** Takes an offer back, also one that was answered. The next one is a new one. */
export async function withdrawOffer(
  sender: Sender,
  offerId: string,
  { seen, email }: { seen: OfferAnswer | null; email: boolean },
  channel: MailChannel,
  { client = db, now = new Date() }: Options = {},
): Promise<OfferMails> {
  const { organizationId } = sender;
  const { offer, lease } = await client.$transaction(async (tx) => {
    const offer = await lastOffer(tx, organizationId, offerId);
    const lease = await openLease(tx, organizationId, offer.leaseId);
    assertSeen(offer, seen);
    await tx.renewalOffer.updateMany({
      where: { id: offerId, organizationId },
      data: { withdrawnAt: now },
    });
    await recordLeaseEvents(tx, organizationId, offer.leaseId, [
      {
        kind: 'NOTE',
        actorName: sender.name,
        message: `Offer of a new lease withdrawn: ${termsText(offer.monthlyRent, offer.endDate)}`,
      },
    ]);
    return { offer, lease };
  });
  if (!email) return NO_MAILS;
  return emailOffer(sender, offer, lease, channel, { client, now, what: 'withdrawn' });
}

type Answering = Pick<AuthSession, 'role' | 'areas' | 'organizationId' | 'subjectId' | 'name'> & {
  tenantId?: string | null;
};

/**
 * What the tenants say to an offer: one of them, or a manager they told. A manager can put it right
 * later on, or take it back so that they can answer again; a tenant who changes their mind has to
 * talk to the manager.
 */
export async function answerOffer(
  who: Answering,
  offerId: string,
  answer: OfferAnswer | null,
  {
    client = db,
    now = new Date(),
    seen,
  }: Options & {
    /** The answer that stood there when the manager gave this one. */
    seen?: OfferAnswer | null;
  } = {},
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
    assertSeen(offer, seen);
    await tx.renewalOffer.updateMany({
      where: { id: offerId, organizationId },
      data: answer
        ? { answer, answeredAt: now, answeredById: subjectId }
        : { answer, answeredAt: null, answeredById: null },
    });
    const name = manager ? listText(people.map((one) => one.name)) : tenant!.name;
    await recordLeaseEvents(tx, organizationId, offer.leaseId, [
      {
        kind: 'NOTE',
        tenantId: manager ? null : tenant!.id,
        actorName: who.name,
        message: !answer
          ? 'Answer to the new lease undone'
          : answer === 'AGREED'
            ? `${name} agreed to a new lease: ${termsText(offer.monthlyRent, offer.endDate)}`
            : `${name} turned down the new lease`,
      },
    ]);
  });
}
