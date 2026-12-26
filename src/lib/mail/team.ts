import type { PrismaClient } from '@prisma/client';
import { may, type Area } from '@/lib/auth/areas';

/**
 * Where news for a landlord goes: to whoever it is about, as long as that is still their work; else
 * to everybody whose work it is. Nobody is written to who doesn't want to be.
 */
export async function teamToTell(
  organizationId: string,
  areas: readonly Area[],
  first: string | null,
  client: PrismaClient,
): Promise<string[]> {
  const team = await client.user.findMany({
    where: {
      organizationId,
      role: { in: ['MANAGER', 'HELPER'] },
      passwordHash: { not: null },
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: { id: true, email: true, role: true, areas: true, emailNotificationsEnabled: true },
  });
  const theirs = team.filter((one) => may(one, ...areas));
  const own = theirs.filter(({ id }) => id === first);
  return (own.length ? own : theirs).flatMap(({ email, emailNotificationsEnabled }) =>
    emailNotificationsEnabled ? email : [],
  );
}
