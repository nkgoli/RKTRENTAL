import type { Prisma, PrismaClient } from '@prisma/client';
import { db } from '@/lib/db/client';
import type { Company } from './core';

/** What is read of an organization to show its company. */
export const companyParts = {
  name: true,
  address: true,
  phone: true,
  email: true,
  logo: { select: { id: true, width: true, height: true, updatedAt: true } },
} as const satisfies Prisma.OrganizationSelect;
type Row = Prisma.OrganizationGetPayload<{ select: typeof companyParts }>;

export const companyOf = ({ name, address, phone, email, logo }: Row): Company => ({
  ...{ name, address, phone, email },
  logo: logo && {
    // Whoever has kept the picture before this one gets the new one.
    href: `/logo/${logo.id}.png?v=${logo.updatedAt.getTime().toString(36)}`,
    width: logo.width,
    height: logo.height,
  },
});

export const loadCompany = async (
  organizationId: string,
  client: Pick<PrismaClient, 'organization'> = db,
): Promise<Company> =>
  companyOf(
    await client.organization.findUniqueOrThrow({
      where: { id: organizationId },
      select: companyParts,
    }),
  );
