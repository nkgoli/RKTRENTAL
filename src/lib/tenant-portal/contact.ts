import type { PrismaClient } from '@prisma/client';
import { isKnown, type Company } from '@/lib/company/core';
import { loadCompany } from '@/lib/company/load';
import { db } from '@/lib/db/client';

/** How a tenant reaches whoever manages their home. */
export type Contact = Company & {
  /** It is the company that says so. */
  isCompany: boolean;
};

/**
 * Whom tenants write to or call: the company, once it says how. Before that, and for what it leaves out,
 * it is a manager: one with a number, else whoever has been there longest.
 */
export async function managerContact(
  organizationId: string,
  client: Pick<PrismaClient, 'organization' | 'user'> = db,
): Promise<Contact> {
  const [company, managers] = await Promise.all([
    loadCompany(organizationId, client),
    client.user.findMany({
      where: { organizationId, role: 'MANAGER' },
      orderBy: { createdAt: 'asc' },
      select: { name: true, email: true, phone: true },
    }),
  ]);
  const one = managers.find(({ phone }) => phone?.trim()) ?? managers[0];
  const phone = one?.phone?.trim() || null;
  const email = one?.email ?? null;
  const isCompany = isKnown(company);
  return isCompany
    ? { ...company, phone: company.phone ?? phone, email: company.email ?? email, isCompany }
    : {
        name: one?.name ?? 'your property manager',
        ...{ address: null, phone, email, logo: null, isCompany },
      };
}
