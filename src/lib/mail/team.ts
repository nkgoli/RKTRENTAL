import type { PrismaClient } from '@prisma/client';
import { may, type Area } from '@/lib/auth/areas';

export type Teammate = {
  id: string;
  name: string;
  email: string;
  role: string;
  areas: Area[];
  emailNotificationsEnabled: boolean;
};

/** Everybody on a landlord's team who can sign in. */
export const teamOf = (organizationId: string, client: PrismaClient): Promise<Teammate[]> =>
  client.user.findMany({
    where: {
      organizationId,
      role: { in: ['MANAGER', 'HELPER'] },
      passwordHash: { not: null },
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: {
      id: true,
      name: true,
      email: true,
      role: true,
      areas: true,
      emailNotificationsEnabled: true,
    },
  });

/**
 * Where news for a landlord goes: to whoever it is about, as long as that is still their work; else
 * to everybody whose work it is. Nobody is written to who doesn't want to be.
 */
export function toTell(
  team: readonly Teammate[],
  areas: readonly Area[],
  first: string | null,
): Teammate[] {
  const theirs = team.filter((one) => may(one, ...areas));
  const own = theirs.filter(({ id }) => id === first);
  return (own.length ? own : theirs).filter((one) => one.emailNotificationsEnabled);
}

export const teamToTell = async (
  organizationId: string,
  areas: readonly Area[],
  first: string | null,
  client: PrismaClient,
): Promise<string[]> =>
  toTell(await teamOf(organizationId, client), areas, first).map(({ email }) => email);
