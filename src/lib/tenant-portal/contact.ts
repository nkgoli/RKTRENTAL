import type { PrismaClient } from '@prisma/client';
import { db } from '@/lib/db/client';

/** How a tenant reaches whoever manages their home. */
export type Contact = { name: string; email: string | null; phone: string | null };

/** The manager tenants write to or call: one with a number, else whoever has been there longest. */
export async function managerContact(
  organizationId: string,
  client: Pick<PrismaClient, 'user'> = db,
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
