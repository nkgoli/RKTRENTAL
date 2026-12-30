import type { PrismaClient } from '@prisma/client';
import { printable, type Letterhead } from '@/lib/pdf/paper';
import type { StorageAdapter } from '@/lib/storage/types';
import { isKnown } from './core';
import { companyParts } from './load';

/** What stands on top of a company's letters. Null for one that says nothing about itself. */
export async function letterheadOf(
  organizationId: string,
  {
    client,
    storage,
  }: { client: Pick<PrismaClient, 'organization'>; storage: Pick<StorageAdapter, 'get'> },
): Promise<Letterhead | null> {
  const { logo, ...words } = await client.organization.findUniqueOrThrow({
    where: { id: organizationId },
    select: {
      ...companyParts,
      logo: { select: { storageKey: true, width: true, height: true } },
    },
  });
  if (!isKnown({ ...words, logo: logo && { ...logo, href: '' } })) return null;
  // A letter goes out without its logo rather than not at all.
  const file = logo && (await storage.get(logo.storageKey).catch(() => null));
  return {
    ...(await printable(words)),
    logo: file ? { body: file.body, width: logo.width, height: logo.height } : null,
  };
}
