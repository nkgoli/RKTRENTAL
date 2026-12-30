import type { PrismaClient } from '@prisma/client';
import type { AuthSession } from '@/lib/auth/session';
import { db } from '@/lib/db/client';
import { newId } from '@/lib/new-id';
import { getStorage } from '@/lib/storage/config';
import { removeStored } from '@/lib/storage/remove';
import type { StorageAdapter } from '@/lib/storage/types';
import type { Company } from './core';
import type { CompanyDetails } from './input';
import { companyOf, companyParts } from './load';
import type { LogoFile } from './logo';

type Storage = Pick<StorageAdapter, 'put' | 'delete'>;

/** Keeps what a company says about itself. Without a name it is called like whoever saves it. */
export async function saveCompany(
  { subjectId, organizationId }: Pick<AuthSession, 'subjectId' | 'organizationId'>,
  details: CompanyDetails,
  /** Another one, or null for none. Left out, it stays as it is. */
  logo: LogoFile | null | undefined,
  { client = db, storage = getStorage() }: { client?: PrismaClient; storage?: Storage } = {},
): Promise<Company> {
  const away = (key: string) => removeStored([key], (one) => storage.delete(one));
  const storageKey = logo && `org/${organizationId}/logo/${newId()}.png`;
  try {
    if (storageKey) await storage.put(storageKey, logo.body, 'image/png');
    const { row, before } = await client.$transaction(async (tx) => {
      // Of two pictures that are sent at once, one takes the place of the other.
      await tx.$queryRaw`SELECT id FROM "Organization" WHERE id = ${organizationId} FOR UPDATE`;
      const earlier = await tx.companyLogo.findUnique({ where: { organizationId } });
      if (storageKey) {
        const picture = { storageKey, width: logo.width, height: logo.height };
        await tx.companyLogo.upsert({
          where: { organizationId },
          create: { organizationId, ...picture },
          update: picture,
        });
      } else if (logo === null) await tx.companyLogo.deleteMany({ where: { organizationId } });
      const { name } = details.name
        ? details
        : await tx.user.findFirstOrThrow({ where: { id: subjectId, organizationId } });
      return {
        row: await tx.organization.update({
          where: { id: organizationId },
          data: { ...details, name },
          select: companyParts,
        }),
        before: logo === undefined ? null : earlier,
      };
    });
    if (before) await away(before.storageKey);
    return companyOf(row);
  } catch (error) {
    if (storageKey) await away(storageKey);
    throw error;
  }
}

/** The picture itself, for everybody. */
export async function logoFile(
  id: string,
  {
    client = db,
    storage = getStorage(),
  }: { client?: Pick<PrismaClient, 'companyLogo'>; storage?: Pick<StorageAdapter, 'get'> } = {},
): Promise<Uint8Array | null> {
  const logo = await client.companyLogo.findUnique({
    where: { id },
    select: { storageKey: true },
  });
  return (logo && (await storage.get(logo.storageKey))?.body) ?? null;
}
