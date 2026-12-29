import type { EmailDelivery, PrismaClient } from '@prisma/client';
import {
  AccountError,
  EmailTakenError,
  invitesTo,
  loginOf,
  openToSign,
  sendInvite,
  signsInWith,
  type Login,
} from '@/lib/auth/accounts';
import { sameEmail } from '@/lib/auth/email';
import { db } from '@/lib/db/client';
import type { OpenChannel, Sender } from '@/lib/mail/channel';
import { ownerInviteMail } from '@/lib/mail/messages';
import type { OwnerInput } from './validation';

/** The people property belongs to. Each is an account, because an owner signs leases with it. */

export type OwnerRow = {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  /** A manager with property of their own. Their account is theirs, not a contact to edit. */
  manager: boolean;
  properties: { id: string; name: string; units: number }[];
  login: Login;
  /** A lease waits for their signature. */
  signing: boolean;
  /** Nothing is theirs and no lease was ever theirs to sign, so they can be taken off the list. */
  removable: boolean;
};

export async function listOwnerRows(
  organizationId: string,
  { client = db, now = Date.now() }: { client?: PrismaClient; now?: number } = {},
): Promise<OwnerRow[]> {
  const users = await client.user.findMany({
    where: {
      organizationId,
      OR: [{ role: 'OWNER' }, { role: 'MANAGER', ownedProperties: { some: { archivedAt: null } } }],
    },
    include: {
      ownedProperties: {
        where: { archivedAt: null },
        orderBy: { name: 'asc' },
        select: {
          id: true,
          name: true,
          _count: { select: { units: { where: { status: { not: 'ARCHIVED' } } } } },
        },
      },
      _count: {
        select: { ownedProperties: true, agreementParties: true, maintenanceEvents: true },
      },
    },
  });
  const waiting = users.filter(({ role, passwordHash }) => role === 'OWNER' && !passwordHash);
  const [invites, unsigned] = await Promise.all([
    waiting.length
      ? invitesTo(
          client,
          organizationId,
          waiting.map(({ email }) => email),
        )
      : [],
    client.leaseAgreementParty.findMany({
      where: {
        userId: { in: users.map(({ id }) => id) },
        signedAt: null,
        agreement: openToSign(organizationId),
      },
      select: { userId: true },
    }),
  ]);
  const signing = new Set(unsigned.map(({ userId }) => userId));
  // By name whatever the case, which a database sorts by its own rules.
  users.sort((a, b) => a.name.localeCompare(b.name) || a.email.localeCompare(b.email));
  return users.map((user) => ({
    id: user.id,
    name: user.name,
    email: user.email,
    phone: user.phone,
    manager: user.role === 'MANAGER',
    properties: user.ownedProperties.map(({ id, name, _count }) => ({
      id,
      name,
      units: _count.units,
    })),
    login: loginOf(user, invites, now),
    signing: signing.has(user.id),
    removable:
      user.role === 'OWNER' && Object.values(user._count).every((references) => references === 0),
  }));
}

export type SavedOwner = { id: string; name: string; email: string };

/** Adds an owner, or changes how one is reached when `ownerId` says whom. */
export async function saveOwner(
  organizationId: string,
  ownerId: string | null,
  { name, email, phone }: OwnerInput,
  client: PrismaClient = db,
): Promise<SavedOwner> {
  return client.$transaction(async (tx) => {
    const owner = ownerId
      ? await tx.user.findFirst({ where: { id: ownerId, organizationId, role: 'OWNER' } })
      : null;
    if (ownerId && !owner) throw new AccountError('Owner not found.');
    if (owner && sameEmail(owner.email, email)) {
      // Not a change to their login: nobody is signed out, and links they were sent keep working.
      await tx.$executeRaw`UPDATE "User" SET name = ${name}, phone = ${phone} WHERE id = ${owner.id}`;
      return { id: owner.id, name, email: owner.email };
    }
    const holder = await signsInWith(tx, organizationId, email);
    if (holder) throw new EmailTakenError(`${holder.name} already uses this email.`);
    const select = { id: true, name: true, email: true };
    return owner
      ? // Whoever has the old email must not get in with it any more, nor with a link sent to it.
        tx.user.update({
          where: { id: owner.id },
          data: { name, email, phone, passwordHash: null },
          select,
        })
      : tx.user.create({ data: { organizationId, role: 'OWNER', name, email, phone }, select });
  });
}

/**
 * Turns off an owner's login, or takes back the invite to one: they are signed out, and no link they
 * were sent works any more. They stay an owner, and the next invite lets them in again.
 */
export async function turnOffOwnerLogin(
  organizationId: string,
  ownerId: string,
  client: PrismaClient = db,
): Promise<void> {
  const { count } = await client.user.updateMany({
    where: { id: ownerId, organizationId, role: 'OWNER' },
    data: { passwordHash: null },
  });
  if (!count) throw new AccountError('Owner not found.');
}

/** Takes somebody off the list who was added by mistake. Owners with a history stay. */
export async function removeOwner(
  organizationId: string,
  ownerId: string,
  client: PrismaClient = db,
): Promise<void> {
  const { count } = await client.user.deleteMany({
    where: {
      id: ownerId,
      organizationId,
      role: 'OWNER',
      ownedProperties: { none: {} },
      agreementParties: { none: {} },
      maintenanceEvents: { none: {} },
    },
  });
  if (!count) throw new AccountError('They own a property or were sent a lease.');
}

export async function inviteOwner(
  sender: Sender,
  ownerId: string,
  channel: OpenChannel,
  { client = db, now = Date.now() }: { client?: PrismaClient; now?: number } = {},
): Promise<EmailDelivery> {
  const owner = await client.user.findFirst({
    where: { id: ownerId, organizationId: sender.organizationId, role: 'OWNER' },
    include: {
      ownedProperties: {
        where: { archivedAt: null },
        orderBy: { name: 'asc' },
        select: { name: true },
      },
    },
  });
  if (!owner) throw new AccountError('Owner not found.');
  const homes = owner.ownedProperties.map(({ name }) => name);
  return sendInvite(sender, owner, channel, (about) => ownerInviteMail({ ...about, homes }), {
    client,
    now,
  });
}
