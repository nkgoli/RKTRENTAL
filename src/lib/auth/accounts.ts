import type { EmailDelivery, Prisma, PrismaClient, User } from '@prisma/client';
import { db } from '@/lib/db/client';
import { agreementText } from '@/lib/leases/core';
import { currentLease } from '@/lib/leases/current';
import type { OpenChannel, Sender } from '@/lib/mail/channel';
import type { MailContent } from '@/lib/mail/layout';
import { inviteMail } from '@/lib/mail/messages';
import { nextKey } from '@/lib/mail/pace';
import { sendMail, type MailKind } from '@/lib/mail/send';
import { mailStatus, type MailStatus } from '@/lib/mail/status';
import { validEmail } from '@/lib/notifications/reminder-content';
import { unitLabel } from '@/lib/properties/format';
import { lockTenantContacts } from '@/lib/tenants/identity';
import { authenticateCredentials } from './credentials';
import { emailIs, sameEmail } from './email';
import { inUse, lockEmail, usersWith } from './logins';
import { hashPassword } from './password';
import { roleHome } from './policy';
import {
  createRecoveryToken,
  INVITE_TOKEN_TTL_MS,
  recoveryTokenClaims,
  verifyRecoveryToken,
  type RecoveryIdentity,
} from './recovery-token';
import type { AuthRole, SessionIdentity } from './session';

/** Why somebody cannot be given a login, in words a manager can act on. */
export class AccountError extends Error {}

/* ------------------------------------------------------------------------ Where a login stands */

export type Login = {
  /** 'invited' once the emailed link went out, until they choose a password. */
  state: 'none' | 'invited' | 'active';
  /** The last email with a link to choose a password, and whether that link has run out. */
  mail: MailStatus | null;
  expired: boolean;
};

/** Every email that could have let somebody in, the latest first. */
export function invitesTo(client: PrismaClient, organizationId: string, emails: string[]) {
  return client.emailDelivery.findMany({
    where: {
      organizationId,
      kind: { in: ['ACCOUNT_INVITE', 'LEASE_SIGN'] satisfies MailKind[] },
      OR: emails.map((email) => ({ recipient: emailIs(email) })),
    },
    orderBy: { sentAt: 'desc' },
    select: { id: true, recipient: true, status: true, sentAt: true, errorCode: true },
  });
}

export function loginOf(
  user: Pick<User, 'email' | 'passwordHash' | 'updatedAt'> | null,
  invites: Awaited<ReturnType<typeof invitesTo>>,
  now: number,
): Login {
  if (user?.passwordHash) return { state: 'active', mail: null, expired: false };
  const mails = invites.filter(({ recipient }) => user && sameEmail(recipient, user.email));
  const mail = mails.length ? mailStatus(mails[0]) : null;
  // Nobody is invited by an email that never left.
  const arrived = mails.find(({ status }) => status !== 'FAILED');
  if (!user || !arrived) return { state: 'none', mail, expired: false };
  return {
    state: 'invited',
    mail,
    // A changed account ends the links sent before.
    expired:
      arrived.sentAt.getTime() + INVITE_TOKEN_TTL_MS <= now || arrived.sentAt < user.updatedAt,
  };
}

export type TenantLogin = Login & {
  /** What they sign in with. */
  email: string | null;
  /** The email on file, which a new invite goes to. */
  contact: string | null;
  /** Somebody else at this landlord signs in with the email on file. */
  taken: boolean;
};

export async function tenantLogin(
  organizationId: string,
  tenantId: string,
  { client = db, now = Date.now() }: { client?: PrismaClient; now?: number } = {},
): Promise<TenantLogin | null> {
  const [tenant, taken] = await Promise.all([
    client.tenant.findFirst({
      where: { id: tenantId, organizationId },
      select: { email: true, user: true },
    }),
    tenantsWithTakenEmail(organizationId, client),
  ]);
  if (!tenant) return null;
  const contact = tenant.email?.trim() || null;
  const user = tenant.user?.role === 'TENANT' ? tenant.user : null;
  const invites =
    user && !user.passwordHash && sameEmail(user.email, contact)
      ? await invitesTo(client, organizationId, [user.email])
      : [];
  return {
    ...loginOf(user, invites, now),
    email: user?.email ?? null,
    contact,
    taken: taken.has(tenantId),
  };
}

/* ------------------------------------------------------------------------------ Opening a login */

/**
 * Who has an email at a landlord, where it belongs to one account. It stays that way until the
 * transaction ends. That another landlord has an account with it is nobody's business but theirs.
 */
export async function holderOf(
  tx: Prisma.TransactionClient,
  organizationId: string,
  email: string,
) {
  await lockEmail(tx, email);
  return tx.user.findFirst({
    where: { organizationId, email: emailIs(email) },
    include: { tenant: { select: { id: true } } },
  });
}

/**
 * The account a tenant signs in with, opened when they have none. It has no password: only the link
 * emailed to them can set one. A login already in use is kept, unless `move` says that person's
 * email has changed for good; the old login then stops working.
 */
export async function openTenantAccount(
  tx: Prisma.TransactionClient,
  organizationId: string,
  tenantId: string,
  { move = false } = {},
): Promise<User> {
  await lockTenantContacts(tx, organizationId);
  const tenant = await tx.tenant.findFirst({
    where: { id: tenantId, organizationId },
    include: { user: true },
  });
  if (!tenant) throw new AccountError('Tenant not found.');
  const email = tenant.email?.trim().toLowerCase();
  if (!email) throw new AccountError('Add an email first.');
  if (!validEmail(email)) throw new AccountError(`${email} is not a valid email.`);
  const { user } = tenant;
  if (user && (sameEmail(user.email, email) || (user.passwordHash && !move))) return user;

  const holder = await holderOf(tx, organizationId, email);
  // A tenant's account nobody is linked to any more can be theirs.
  if (holder && (holder.role !== 'TENANT' || holder.tenant))
    throw new AccountError('Someone else signs in with this email.');
  // The same account: the leases they signed with it stay theirs.
  if (user && !holder)
    return tx.user.update({ where: { id: user.id }, data: { email, passwordHash: null } });
  const account = holder
    ? await tx.user.update({ where: { id: holder.id }, data: { passwordHash: null } })
    : await tx.user.create({
        data: { organizationId, email, name: tenant.name, role: 'TENANT' },
      });
  await tx.tenant.update({ where: { id: tenant.id }, data: { userId: account.id } });
  return account;
}

/** Tenants who cannot be given a login: somebody else here signs in with their email. */
export async function tenantsWithTakenEmail(
  organizationId: string,
  client: PrismaClient = db,
): Promise<Set<string>> {
  const rows = await client.$queryRaw<{ id: string }[]>`
    SELECT DISTINCT tenant.id
    FROM "Tenant" tenant
    JOIN "User" account
      ON account."organizationId" = tenant."organizationId"
      AND lower(account.email) = lower(btrim(tenant.email))
    LEFT JOIN "Tenant" holder ON holder."userId" = account.id
    WHERE tenant."organizationId" = ${organizationId}
      AND account.id IS DISTINCT FROM tenant."userId"
      AND NOT (account.role = 'TENANT' AND holder.id IS NULL)`;
  return new Set(rows.map(({ id }) => id));
}

/**
 * A login nobody has opened yet follows the email on file, and the links sent before stop working.
 * One in use stays as it is: moving it is a decision of its own.
 */
export async function followContactEmail(
  tx: Prisma.TransactionClient,
  organizationId: string,
  tenantId: string,
) {
  const tenant = await tx.tenant.findFirst({
    where: { id: tenantId, organizationId },
    include: { user: true },
  });
  const user = tenant?.user;
  if (!user || user.passwordHash || sameEmail(tenant.email, user.email)) return;
  try {
    await openTenantAccount(tx, organizationId, tenantId);
  } catch (error) {
    if (!(error instanceof AccountError)) throw error;
    // Nowhere to follow to. The old links still have to end.
    await tx.user.update({ where: { id: user.id }, data: { updatedAt: new Date() } });
  }
}

/* --------------------------------------------------------------------------------- Inviting */

/** Only tenants and owners are let in by an emailed link; a manager's account can do far more. */
export const canBeInvited = (user: Pick<User, 'role' | 'passwordHash'>) =>
  !user.passwordHash && (user.role === 'TENANT' || user.role === 'OWNER');

/** The link that opens an account, and then the lease it was sent for. */
export const inviteUrl = (
  user: RecoveryIdentity,
  origin: string,
  { now, leaseId }: { now?: number; leaseId?: string } = {},
) =>
  `${origin}/welcome/${createRecoveryToken(user, { now, purpose: 'account-invite' })}` +
  (leaseId ? `?lease=${encodeURIComponent(leaseId)}` : '');

/** Emails somebody the link that opens their account. */
export async function sendInvite(
  sender: Sender,
  user: User,
  channel: OpenChannel,
  write: (about: { name: string; url: string; manager: string; from: string }) => MailContent,
  { client = db, now = Date.now() }: { client?: PrismaClient; now?: number } = {},
): Promise<EmailDelivery> {
  if (!canBeInvited(user)) throw new AccountError('They already have a login.');
  const { organizationId } = sender;
  const about = `account-invite:${user.id}`;
  const eventKey = await nextKey(client, organizationId, about, user.email, now);
  const { name: from } = await client.organization.findUniqueOrThrow({
    where: { id: organizationId },
  });
  const url = inviteUrl(user, channel.origin, { now });
  return sendMail(
    {
      organizationId,
      eventKey,
      kind: 'ACCOUNT_INVITE',
      recipient: user.email,
      replyTo: sender.email,
      content: write({ name: user.name, url, manager: sender.name, from }),
    },
    { client, transport: channel.transport },
  );
}

export async function inviteTenant(
  sender: Sender,
  tenantId: string,
  channel: OpenChannel,
  {
    move = false,
    client = db,
    now = Date.now(),
  }: { move?: boolean; client?: PrismaClient; now?: number } = {},
): Promise<EmailDelivery> {
  const { organizationId } = sender;
  const user = await client.$transaction((tx) =>
    openTenantAccount(tx, organizationId, tenantId, { move }),
  );
  const leases = await client.lease.findMany({
    where: { organizationId, status: 'ACTIVE', tenants: { some: { tenantId } } },
    omit: agreementText,
    include: { unit: { include: { property: true } } },
  });
  const lease = currentLease(leases, new Date(now));
  const place = lease && unitLabel(lease.unit.property, lease.unit);
  return sendInvite(sender, user, channel, (about) => inviteMail({ ...about, place }), {
    client,
    now,
  });
}

/* --------------------------------------------------------------------------- Using the link */

const invited = { tenant: { select: { id: true, name: true } } } satisfies Prisma.UserInclude;
type InvitedUser = Prisma.UserGetPayload<{ include: typeof invited }>;
type LinkOptions = { client?: PrismaClient; now?: number; secret?: string };

export type Invite = {
  user: InvitedUser;
  /** The account has a password: the link was used. */
  used: boolean;
  /** They have a password already, for an account with another landlord. */
  known: boolean;
};

/**
 * What an invite link leads to: a password to choose, or a login that already has one. Null when the
 * link is too old, was replaced or was never ours.
 */
export async function readInvite(
  token: string,
  { client = db, now = Date.now(), secret }: LinkOptions = {},
): Promise<Invite | null> {
  const purpose = 'account-invite';
  const claims = recoveryTokenClaims(token, now, purpose, { expired: true });
  if (!claims) return null;
  const user = await client.user.findFirst({
    where: { id: claims.subjectId, organizationId: claims.organizationId },
    include: invited,
  });
  if (!user || (user.role === 'TENANT' ? !user.tenant : user.role !== 'OWNER')) return null;
  // As it was when the link was made: whoever holds it was invited, whatever happened since.
  const asInvited = { ...user, passwordHash: null, updatedAt: new Date(claims.authVersion) };
  const options = { now, secret, purpose } as const;
  if (!verifyRecoveryToken(token, asInvited, { ...options, expired: true })) return null;
  if (user.passwordHash) return { user, used: true, known: true };
  if (!verifyRecoveryToken(token, user, options)) return null;
  return { user, used: false, known: (await usersWith(user.email, client)).some(inUse) };
}

/** Somebody has a password for this email already, and that was not it. */
export class WrongPasswordError extends Error {}

/**
 * Opens the account and says who that is, or null when the link no longer holds. Whoever has no
 * password yet chooses one; whoever has one for another landlord's account enters that, and it opens
 * this one as well.
 */
export async function acceptInvite(
  token: string,
  password: string,
  options: LinkOptions & {
    hash?: typeof hashPassword;
    authenticate?: typeof authenticateCredentials;
  } = {},
): Promise<SessionIdentity | null> {
  const { client = db, authenticate = authenticateCredentials } = options;
  const invite = await readInvite(token, options);
  if (!invite || invite.used) return null;
  const { user, known } = invite;
  if (!known && (password.length < 12 || password.length > 128)) return null;
  const [login] = known ? await authenticate(user.email, password) : [];
  if (known && !login) throw new WrongPasswordError();
  const chosen = known ? null : await (options.hash ?? hashPassword)(password);
  const now = options.now ?? Date.now();
  // Hashing takes a moment, in which the link can run out.
  if (!verifyRecoveryToken(token, user, { ...options, now, purpose: 'account-invite' }))
    return null;
  const updatedAt = new Date(Math.max(now, user.updatedAt.getTime() + 1));
  const name = user.tenant?.name ?? user.name;
  const opened = await client.$transaction(async (tx) => {
    await lockEmail(tx, user.email);
    const accounts = await usersWith(user.email, tx);
    // The one they gave the password of, unless that has changed since.
    const source = accounts.find(
      ({ id, updatedAt }) => id === login?.subjectId && updatedAt.getTime() === login.authVersion,
    );
    // With one email there is one password, so nobody chooses a second one at the same moment.
    const passwordHash = login ? source?.passwordHash : accounts.some(inUse) ? null : chosen;
    if (!passwordHash) return false;
    // One of two people with the same link wins; the other finds an account that has a password.
    const { count } = await tx.user.updateMany({
      where: {
        id: user.id,
        organizationId: user.organizationId,
        passwordHash: null,
        updatedAt: user.updatedAt,
      },
      data: { passwordHash, updatedAt, name },
    });
    return count === 1;
  });
  if (!opened) return null;
  return {
    subjectId: user.id,
    organizationId: user.organizationId,
    authVersion: updatedAt.getTime(),
    email: user.email,
    name,
    role: user.role as AuthRole,
    ...(user.role === 'TENANT' && user.tenant ? { tenantId: user.tenant.id } : {}),
    ...(login ? { several: true } : {}),
  };
}

/**
 * Where an invited person goes: to the lease they were asked to sign, or any other that waits for
 * them, or home. The lease comes from the link, so its page still checks who may see it.
 */
export async function landingPage(
  {
    organizationId,
    subjectId,
    role,
  }: Pick<SessionIdentity, 'organizationId' | 'subjectId'> & {
    role: string;
  },
  leaseId = '',
  client: PrismaClient = db,
): Promise<string> {
  if (/^[A-Za-z0-9_-]{1,100}$/.test(leaseId)) return `/sign/leases/${leaseId}`;
  const waiting = await client.leaseAgreementParty.findFirst({
    where: {
      organizationId,
      userId: subjectId,
      signedAt: null,
      agreement: {
        supersededAt: null,
        signedAt: null,
        lease: { status: { in: ['DRAFT', 'ACTIVE'] } },
      },
    },
    orderBy: { agreement: { createdAt: 'desc' } },
    select: { agreement: { select: { leaseId: true } } },
  });
  return waiting ? `/sign/leases/${waiting.agreement.leaseId}` : roleHome(role as AuthRole);
}
