import type { PrismaClient } from '@prisma/client';

/**
 * Where news for a landlord goes: to whoever it is about, as long as they work there; else to all who
 * run the company. Nobody is written to who doesn't want to be.
 */
export async function managersToTell(
  organizationId: string,
  first: string | null,
  client: PrismaClient,
): Promise<string[]> {
  const managers = await client.user.findMany({
    where: { organizationId, role: 'MANAGER', passwordHash: { not: null } },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: { id: true, email: true, emailNotificationsEnabled: true },
  });
  const own = managers.filter(({ id }) => id === first);
  return (own.length ? own : managers).flatMap(({ email, emailNotificationsEnabled }) =>
    emailNotificationsEnabled ? email : [],
  );
}
