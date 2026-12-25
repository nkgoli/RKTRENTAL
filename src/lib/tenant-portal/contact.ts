import type { PrismaClient } from '@prisma/client';
import type { AuthSession } from '@/lib/auth/session';
import { db } from '@/lib/db/client';

type Client = Pick<PrismaClient, 'user' | '$executeRaw'>;
type Manager = Pick<AuthSession, 'subjectId' | 'organizationId'>;

/** How a tenant reaches whoever manages their home. */
export type Contact = { name: string; email: string | null; phone: string | null };

/** The manager tenants write to or call: one with a number, else whoever has been there longest. */
export async function managerContact(
  organizationId: string,
  client: Pick<Client, 'user'> = db,
): Promise<Contact> {
  const managers = await client.user.findMany({
    where: { organizationId, role: 'MANAGER' },
    orderBy: { createdAt: 'asc' },
    select: { name: true, email: true, phone: true },
  });
  const one = managers.find(({ phone }) => phone?.trim()) ?? managers[0];
  return {
    name: one?.name ?? 'your property manager',
    email: one?.email ?? null,
    phone: one?.phone?.trim() || null,
  };
}

/** The number a manager gave their tenants. */
export async function ownPhone(
  { subjectId, organizationId }: Manager,
  client: Pick<Client, 'user'> = db,
): Promise<string | null> {
  const user = await client.user.findFirst({
    where: { id: subjectId, organizationId, role: 'MANAGER' },
    select: { phone: true },
  });
  return user?.phone ?? null;
}

/** Keeps it. It is no change to their login, so they stay signed in (see `hydrateCurrentSession`). */
export async function saveOwnPhone(
  { subjectId, organizationId }: Manager,
  phone: string | null,
  client: Pick<Client, '$executeRaw'> = db,
): Promise<void> {
  await client.$executeRaw`UPDATE "User" SET phone = ${phone}
    WHERE id = ${subjectId} AND "organizationId" = ${organizationId} AND role = 'MANAGER'`;
}
