import type { PrismaClient } from '@prisma/client';
import { readLogo } from '../../src/lib/company/logo';
import { saveCompany } from '../../src/lib/company/store';
import type { StorageAdapter } from '../../src/lib/storage/types';
import { signPng } from './image';
import { company } from './plan';

const sampleCompany = {
  name: company,
  address: '500 Congress Ave\nSuite 210\nAustin, TX 78701',
  phone: '(512) 555-0120',
  email: 'office@rocketrental.example',
};

/** What the sample company says about itself, with a logo of its own. */
export async function fillCompany(
  { organizationId, id: subjectId }: { organizationId: string; id: string },
  { client, storage }: { client: PrismaClient; storage: StorageAdapter },
): Promise<void> {
  const logo = await readLogo(signPng());
  if ('problem' in logo) throw new Error(logo.problem);
  await saveCompany({ subjectId, organizationId }, sampleCompany, logo, { client, storage });
}
