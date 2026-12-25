import type { PrismaClient } from '@prisma/client';
import { db } from '@/lib/db/client';
import { validPhone } from '@/lib/tenants/validation';
import type { AuthSession } from './session';
import { COMPANY_LENGTH, NAME_LENGTH } from './sign-up-fields';

/** What a manager says about themselves. Nothing is left empty but the company and the phone. */
export type OwnDetails = { name: string; company: string; phone: string };
export type DetailErrors = Partial<Record<keyof OwnDetails, string>>;
type Manager = Pick<AuthSession, 'subjectId' | 'organizationId'>;

export async function ownDetails(
  { subjectId, organizationId }: Manager,
  client: Pick<PrismaClient, 'user'> = db,
): Promise<OwnDetails | null> {
  const user = await client.user.findFirst({
    where: { id: subjectId, organizationId, role: 'MANAGER' },
    select: { name: true, phone: true, organization: { select: { name: true } } },
  });
  if (!user) return null;
  // Whoever has no company does business in their own name.
  const company = user.organization.name === user.name ? '' : user.organization.name;
  return { name: user.name, company, phone: user.phone ?? '' };
}

export function detailErrors({ name, company, phone }: OwnDetails): DetailErrors | null {
  const errors: DetailErrors = {};
  if (!name) errors.name = 'Enter your name.';
  else if (name.length > NAME_LENGTH) errors.name = `Use no more than ${NAME_LENGTH} characters.`;
  if (company.length > COMPANY_LENGTH)
    errors.company = `Use no more than ${COMPANY_LENGTH} characters.`;
  if (phone && (phone.length > 40 || !validPhone(phone)))
    errors.phone = 'Enter a valid phone number.';
  return Object.keys(errors).length ? errors : null;
}

/** Keeps them. They are no change to the login, so nobody is signed out (`hydrateCurrentSession`). */
export async function saveOwnDetails(
  { subjectId, organizationId }: Manager,
  { name, company, phone }: OwnDetails,
  client: Pick<PrismaClient, '$executeRaw'> = db,
): Promise<void> {
  await client.$executeRaw`WITH who AS (
      UPDATE "User" SET name = ${name}, phone = ${phone || null}
      WHERE id = ${subjectId} AND "organizationId" = ${organizationId} AND role = 'MANAGER'
      RETURNING "organizationId"
    )
    UPDATE "Organization" SET name = ${company || name} FROM who WHERE id = who."organizationId"`;
}
