import type { EmailDelivery, Prisma, PrismaClient, User } from '@prisma/client';
import {
  AccountError,
  EmailTakenError,
  invitesTo,
  loginOf,
  sendInvite,
  signsInWith,
  type Login,
} from '@/lib/auth/accounts';
import { areasOf, type Access } from '@/lib/auth/areas';
import { sameEmail } from '@/lib/auth/email';
import type { AuthSession } from '@/lib/auth/session';
import { db } from '@/lib/db/client';
import { listText } from '@/lib/lease-create/format';
import type { OpenChannel, Sender } from '@/lib/mail/channel';
import { teamInviteMail } from '@/lib/mail/messages';
import type { MemberInput } from './validation';

/**
 * Who works for a landlord: whoever runs the company, and helpers with a part of it. A helper who is
 * taken off keeps nothing but their name, which stands beside what they did.
 */

type Viewer = Pick<AuthSession, 'organizationId' | 'subjectId'>;

export const TEAM = {
  OR: [{ role: 'MANAGER' }, { role: 'HELPER', areas: { isEmpty: false } }],
} satisfies Prisma.UserWhereInput;

const include = {
  ownedProperties: { orderBy: { name: 'asc' }, select: { name: true } },
} satisfies Prisma.UserInclude;
type Found = Prisma.UserGetPayload<{ include: typeof include }>;

const accessOf = (user: Pick<User, 'role' | 'areas'>): Access =>
  user.role === 'MANAGER' ? 'ALL' : areasOf(user);

export type TeamRow = {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  access: Access;
  login: Login;
  you: boolean;
  /** Nobody changes what they may do themselves, nor anybody that of whoever was there first. */
  fixed: boolean;
  /** Property that is theirs, and stays so when they are off the team. */
  owns: string[];
};

/** Whoever was there first comes first. */
const team = (client: Prisma.TransactionClient, organizationId: string): Promise<Found[]> =>
  client.user.findMany({
    where: { organizationId, ...TEAM },
    include,
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });
const founderOf = (users: Pick<User, 'id' | 'role'>[]) =>
  users.find(({ role }) => role === 'MANAGER')?.id;

export async function listTeam(
  { organizationId, subjectId }: Viewer,
  { client = db, now = Date.now() }: { client?: PrismaClient; now?: number } = {},
): Promise<TeamRow[]> {
  const users = await team(client, organizationId);
  const waiting = users.filter(({ passwordHash }) => !passwordHash);
  const invites = waiting.length
    ? await invitesTo(
        client,
        organizationId,
        waiting.map(({ email }) => email),
      )
    : [];
  const founder = founderOf(users);
  return users.map((user) => ({
    id: user.id,
    name: user.name,
    email: user.email,
    phone: user.phone,
    access: accessOf(user),
    login: loginOf(user, invites, now),
    you: user.id === subjectId,
    fixed: user.id === subjectId || user.id === founder,
    owns: user.ownedProperties.map(({ name }) => name),
  }));
}

/** Somebody on the team, if whoever asks may change them. */
async function changeable(
  tx: Prisma.TransactionClient,
  { organizationId, subjectId }: Viewer,
  memberId: string,
): Promise<Found> {
  const users = await team(tx, organizationId);
  const member = users.find(({ id }) => id === memberId);
  if (!member) throw new AccountError('They aren’t on your team any more.');
  if (member.id === subjectId) throw new AccountError('You can’t change your own access.');
  if (member.id === founderOf(users))
    throw new AccountError(`${member.name}’s access can’t be changed.`);
  return member;
}

/** What somebody owns is signed for by them, which a helper can't do. */
export class OwnsHomesError extends AccountError {}
function keepOwners(user: Pick<Found, 'name' | 'ownedProperties'>, access: Access) {
  if (access !== 'ALL' && user.ownedProperties.length)
    throw new OwnsHomesError(
      `${user.name} owns ${listText(user.ownedProperties.map(({ name }) => name))}, so they need everything.`,
    );
}

/**
 * What they may do counts from their next click. It is no change to their login: they stay signed
 * in, and a link they were sent keeps working.
 */
const write = (
  tx: Prisma.TransactionClient,
  id: string,
  { name, phone, access }: Omit<MemberInput, 'email'>,
) => tx.$executeRaw`UPDATE "User" SET name = ${name}, phone = ${phone},
    role = ${access === 'ALL' ? 'MANAGER' : 'HELPER'}::"UserRole",
    areas = ${access === 'ALL' ? [] : access}::text[]::"Area"[]
  WHERE id = ${id}`;

export type Saved = {
  id: string;
  name: string;
  /** They can't get in yet: a link to choose a password has to be sent to this email. */
  waits: boolean;
};

/** Adds somebody to the team, or changes who they are and what they may do. */
export async function saveMember(
  who: Viewer,
  memberId: string | null,
  input: MemberInput,
  client: PrismaClient = db,
): Promise<Saved> {
  const { organizationId } = who;
  const { name, email, phone, access } = input;
  return client.$transaction(async (tx) => {
    const member = memberId === null ? null : await changeable(tx, who, memberId);
    if (member) {
      keepOwners(member, access);
      await write(tx, member.id, input);
      if (sameEmail(member.email, email)) return { id: member.id, name, waits: false };
    }
    const holder = await signsInWith(tx, organizationId, email);
    if (!member && holder?.role === 'OWNER') {
      // Whoever owns property here can run the company as well, with the login they have.
      const owner = await tx.user.findUniqueOrThrow({ where: { id: holder.id }, include });
      keepOwners(owner, access);
      await write(tx, owner.id, { ...input, phone: phone ?? owner.phone });
      const waits = owner.passwordHash === null;
      // A sign-in from before still says that they are an owner, and no page of the team opens with it.
      if (!waits)
        await tx.user.update({ where: { id: owner.id }, data: { updatedAt: new Date() } });
      return { id: owner.id, name, waits };
    }
    if (holder) throw new EmailTakenError(`${holder.name} already uses this email.`);
    if (member) {
      // Whoever has the old email must not get in with it any more, nor with a link sent to it.
      await tx.user.update({ where: { id: member.id }, data: { email, passwordHash: null } });
      return { id: member.id, name, waits: true };
    }
    const role = access === 'ALL' ? 'MANAGER' : 'HELPER';
    const areas = access === 'ALL' ? [] : access;
    const { id } = await tx.user.create({
      data: { organizationId, role, areas, name, email, phone },
    });
    return { id, name, waits: true };
  });
}

/**
 * Takes somebody off the team, and signs them out. Whoever owns property stays its owner, with the
 * login they have. Of anybody else only the name is kept, and their email is free again.
 */
export async function removeMember(
  who: Viewer,
  memberId: string,
  client: PrismaClient = db,
): Promise<void> {
  await client.$transaction(async (tx) => {
    const { id, ownedProperties } = await changeable(tx, who, memberId);
    await tx.user.update({
      where: { id },
      data: ownedProperties.length
        ? { role: 'OWNER', areas: [] }
        : {
            role: 'HELPER',
            areas: [],
            email: `${id}@removed.invalid`,
            phone: null,
            passwordHash: null,
          },
    });
  });
}

/** Emails somebody on the team the link to choose a password. */
export async function inviteMember(
  sender: Sender,
  memberId: string,
  channel: OpenChannel,
  { client = db, now = Date.now() }: { client?: PrismaClient; now?: number } = {},
): Promise<EmailDelivery> {
  const member = await client.user.findFirst({
    where: { id: memberId, organizationId: sender.organizationId, ...TEAM },
  });
  if (!member) throw new AccountError('They aren’t on your team any more.');
  const access = accessOf(member);
  return sendInvite(sender, member, channel, (about) => teamInviteMail({ ...about, access }), {
    client,
    now,
  });
}
