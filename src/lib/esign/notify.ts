import type { Prisma, PrismaClient } from '@prisma/client';
import { canBeInvited, inviteUrl } from '@/lib/auth/accounts';
import { may } from '@/lib/auth/areas';
import { db } from '@/lib/db/client';
import { listText } from '@/lib/lease-create/format';
import { agreementText } from '@/lib/leases/core';
import { term } from '@/lib/leases/format';
import type { OpenChannel, Sender } from '@/lib/mail/channel';
import { signMail, signedMail } from '@/lib/mail/messages';
import { MailPaceError, nextKey } from '@/lib/mail/pace';
import { sendMail } from '@/lib/mail/send';
import { mailStatus, type MailStatus } from '@/lib/mail/status';
import { unitLabel } from '@/lib/properties/format';
import { agreementDocument } from './agreement-document';
import type { EmailedSigner } from './signers';

/** The emails around a lease that is out for signature. */

/** Every email that asked somebody to sign this lease, whichever version of it. */
const leaseKey = (leaseId: string) => `lease-sign:${leaseId}:`;
const partyKey = (leaseId: string, agreementId: string, partyId: string) =>
  `${leaseKey(leaseId)}${agreementId}:${partyId}`;

const mailsFor = (client: PrismaClient, organizationId: string, leaseId: string) =>
  client.emailDelivery.findMany({
    where: { organizationId, eventKey: { startsWith: leaseKey(leaseId) } },
    orderBy: { sentAt: 'desc' },
    select: {
      id: true,
      eventKey: true,
      recipient: true,
      status: true,
      sentAt: true,
      errorCode: true,
    },
  });

/** The last email each signer of a sent lease got about it, by who signs. */
export async function signerMails(
  organizationId: string,
  agreement: { id: string; leaseId: string; parties: { id: string }[] },
  client: PrismaClient = db,
): Promise<Record<string, MailStatus>> {
  const sent = await mailsFor(client, organizationId, agreement.leaseId);
  return Object.fromEntries(
    agreement.parties.flatMap(({ id }) => {
      const last = sent.find(({ eventKey }) =>
        eventKey.startsWith(partyKey(agreement.leaseId, agreement.id, id)),
      );
      return last ? [[id, mailStatus(last)]] : [];
    }),
  );
}

const include = {
  parties: { orderBy: { id: 'asc' as const } },
  lease: { omit: agreementText, include: { unit: { include: { property: true } } } },
};
type Sent = Prisma.LeaseAgreementGetPayload<{ include: typeof include }>;
const factsOf = ({ lease, parties }: Sent) => ({
  place: unitLabel(lease.unit.property, lease.unit),
  term: term(lease.startDate, lease.endDate, lease.term === 'MONTHLY'),
  tenants: listText(
    parties.filter(({ role }) => role === 'TENANT').map(({ expectedName }) => expectedName),
  ),
});

/**
 * Emails everyone who still has to sign the lease as it was sent, except whoever is sending it: first
 * those this version has not reached yet, and once it has reached them all, everybody as a reminder.
 * The lease is out either way, so an email that fails is part of the answer and no error.
 */
export async function emailSigners(
  sender: Sender,
  leaseId: string,
  channel: OpenChannel,
  { client = db, now = Date.now() }: { client?: PrismaClient; now?: number } = {},
): Promise<EmailedSigner[]> {
  const { organizationId } = sender;
  const agreement = await client.leaseAgreement.findFirst({
    where: {
      organizationId,
      leaseId,
      supersededAt: null,
      signedAt: null,
      lease: { status: { in: ['DRAFT', 'ACTIVE'] } },
    },
    include,
  });
  if (!agreement) return [];
  const waiting = agreement.parties.filter(
    (party) => !party.signedAt && party.userId !== sender.subjectId,
  );
  const [organization, users, earlier] = await Promise.all([
    client.organization.findUniqueOrThrow({ where: { id: organizationId } }),
    client.user.findMany({
      where: { organizationId, id: { in: waiting.map((party) => party.userId) } },
    }),
    mailsFor(client, organizationId, leaseId),
  ]);
  const { landlord } = agreementDocument(agreement.snapshot);
  const arrived = earlier.filter(({ status }) => status !== 'FAILED');
  const lastTo = ({ id }: { id: string }) =>
    earlier.find(({ eventKey }) => eventKey.startsWith(partyKey(leaseId, agreement.id, id)));
  const reached = (party: { id: string }) => arrived.includes(lastTo(party)!);
  const reminding = waiting.every(reached);
  return Promise.all(
    waiting.map(async (party): Promise<EmailedSigner> => {
      const about = { tenantId: party.tenantId, name: party.expectedName };
      const user = users.find(({ id }) => id === party.userId);
      const key = partyKey(leaseId, agreement.id, party.id);
      const last = lastTo(party);
      if (last && !reminding && reached(party))
        return { ...about, mail: mailStatus(last), before: true };
      if (!user) return { ...about, mail: null };
      const kind = arrived.some(({ eventKey }) => eventKey.startsWith(key))
        ? 'reminder'
        : arrived.some(({ recipient }) => recipient === party.expectedEmail)
          ? 'updated'
          : 'first';
      try {
        const eventKey = last
          ? await nextKey(client, organizationId, key, party.expectedEmail, now)
          : key;
        const opensLogin = canBeInvited(user);
        const row = await sendMail(
          {
            organizationId,
            eventKey,
            kind: 'LEASE_SIGN',
            recipient: party.expectedEmail,
            replyTo: sender.email,
            content: signMail({
              name: party.expectedName,
              signsFor: party.role === 'OWNER' ? landlord || party.expectedName : null,
              kind,
              opensLogin,
              email: party.expectedEmail,
              url: opensLogin
                ? inviteUrl(user, channel.origin, { now, leaseId })
                : `${channel.origin}/sign/leases/${leaseId}`,
              manager: sender.name,
              from: organization.name,
              ...factsOf(agreement),
            }),
          },
          { client, transport: channel.transport },
        );
        return { ...about, mail: mailStatus(row) };
      } catch (error) {
        const mail = last ? mailStatus(last) : null;
        if (error instanceof MailPaceError) return { ...about, mail, problem: error.message };
        console.warn('Signing email could not be sent');
        return { ...about, mail, problem: `The email to ${about.name} could not be sent.` };
      }
    }),
  );
}

/** Tells everyone who signed, and whoever sent the lease, that it is complete. */
export async function emailEveryoneSigned(
  organizationId: string,
  agreementId: string,
  channel: OpenChannel,
  { client = db }: { client?: PrismaClient } = {},
): Promise<void> {
  const agreement = await client.leaseAgreement.findFirst({
    where: { id: agreementId, organizationId, signedAt: { not: null }, supersededAt: null },
    include,
  });
  if (!agreement) return;
  const [organization, users] = await Promise.all([
    client.organization.findUniqueOrThrow({ where: { id: organizationId } }),
    client.user.findMany({
      where: {
        organizationId,
        id: {
          in: [...agreement.parties.map((party) => party.userId), agreement.sentById ?? ''],
        },
      },
    }),
  ]);
  const signed = new Set(agreement.parties.map((party) => party.userId));
  // Whoever sent it may not work with leases any more.
  const readers = users.filter((user) => signed.has(user.id) || may(user, 'LEASING'));
  const sender = readers.find(({ id }) => id === agreement.sentById);
  await Promise.all(
    readers.map((user) =>
      sendMail(
        {
          organizationId,
          eventKey: `lease-signed:${agreementId}`,
          kind: 'LEASE_SIGNED',
          recipient: user.email,
          replyTo: sender && sender.id !== user.id ? sender.email : undefined,
          content: signedMail({
            name: user.name,
            yours: user.role === 'TENANT',
            url: `${channel.origin}${may(user, 'LEASING') ? '' : '/sign'}/leases/${agreement.leaseId}`,
            from: organization.name,
            ...factsOf(agreement),
          }),
        },
        { client, transport: channel.transport },
      ).catch(() => console.warn('Signed lease email could not be sent')),
    ),
  );
}
