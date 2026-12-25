import type { Prisma, PrismaClient, UserRole } from '@prisma/client';
import { db } from '@/lib/db/client';
import { emailIs } from './email';
import { verifyPasswordHash } from './password';
import type { AuthRole, SessionIdentity } from './session';

/**
 * One email can open several accounts, each with another landlord: somebody's own homes, and the one
 * they rent. They all have one password, because whoever reads the email can always choose another.
 */

export type LoginUser = {
  id: string;
  organizationId: string;
  email: string;
  name: string;
  role: UserRole;
  passwordHash: string | null;
  updatedAt: Date;
  tenant: { id: string } | null;
};

/** More than anybody has. */
const MOST = 50;
const NOBODYS_HASH = `scrypt$16384$8$1$${'0'.repeat(32)}$${'0'.repeat(128)}`;
/** The accounts that can be signed in to, a landlord's own first. */
const ROLES: AuthRole[] = ['MANAGER', 'OWNER', 'TENANT', 'ADMIN'];
const rank = ({ role }: Pick<LoginUser, 'role'>) => ROLES.indexOf(role as AuthRole);

/** A tenant's account leads somewhere only while a tenant is linked to it. */
export const leadsSomewhere = (user: Pick<LoginUser, 'role' | 'tenant'>) =>
  rank(user) >= 0 && (user.role !== 'TENANT' || user.tenant !== null);
/** Somebody chose a password for it, and gets in with it. */
export const inUse = (user: LoginUser) => user.passwordHash !== null && leadsSomewhere(user);

export const usersWith = (
  email: string,
  client: Pick<PrismaClient, 'user'> = db,
): Promise<LoginUser[]> =>
  client.user.findMany({
    where: { email: emailIs(email) },
    include: { tenant: { select: { id: true } } },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    take: MOST,
  });

/** What an email opens stays as it is until the transaction ends. */
export async function lockEmail(tx: Prisma.TransactionClient, email: string): Promise<void> {
  const key = `account-email:${email.trim().toLowerCase()}`;
  await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
}

function identities(users: readonly LoginUser[]): SessionIdentity[] {
  const open = users.filter(leadsSomewhere).sort((a, b) => rank(a) - rank(b));
  return open.map((user) => ({
    subjectId: user.id,
    organizationId: user.organizationId,
    authVersion: user.updatedAt.getTime(),
    email: user.email,
    name: user.name,
    role: user.role as AuthRole,
    ...(user.tenant ? { tenantId: user.tenant.id } : {}),
    ...(open.length > 1 ? { several: true } : {}),
  }));
}

/** The accounts a password opens. Finding that there are none takes as long. */
export async function openedBy(
  users: readonly LoginUser[],
  password: string,
  verify = verifyPasswordHash,
): Promise<SessionIdentity[]> {
  const hashes = new Set(users.flatMap(({ passwordHash }) => passwordHash ?? []));
  const right = new Set<string>();
  for (const hash of hashes.size ? hashes : [NOBODYS_HASH])
    if (await verify(password, hash)) right.add(hash);
  return identities(users.filter((user) => user.passwordHash && right.has(user.passwordHash)));
}

/** Every account that opens with the password of the one somebody is signed in to. */
export async function accountsOf(
  { subjectId, email }: Pick<SessionIdentity, 'subjectId' | 'email'>,
  client: PrismaClient = db,
): Promise<SessionIdentity[]> {
  const users = await usersWith(email, client);
  const hash = users.find(({ id }) => id === subjectId)?.passwordHash;
  return hash ? identities(users.filter(({ passwordHash }) => passwordHash === hash)) : [];
}
